/**
 * @hilbras/sdk — tests/anthropic-tool-messages.test.ts
 *
 * Regression tests for the Anthropic adapter's message mapping.
 *
 * The adapter hand-rolled its own canonical→Anthropic conversion instead of
 * using `messageToDict`, and got three things wrong:
 *
 *   1. it read `(m as any).toolCallId` — `Message` has `tool_call_id`, so the
 *      tool *name* was sent as `tool_use_id`;
 *   2. it dropped assistant `tool_calls`, so the `tool_use` block a
 *      `tool_result` refers to was never in the request;
 *   3. it emitted one user message per tool result, producing consecutive
 *      user turns for parallel calls.
 *
 * Together these made every multi-turn tool conversation fail upstream, which
 * broke agents on Claude. The adapter also never reported usage (so budgets
 * were estimated, never settled) and sent images in the OpenAI shape.
 */

import { describe, expect, it } from "vitest";
import { AnthropicAdapter } from "../src/adapters/anthropic.js";
import type { Transport } from "../src/transport/transport.js";
import type { ProviderConfig } from "../src/types/providers.js";
import type { Message } from "../src/types/messages.js";

const provider: ProviderConfig = {
  name: "anthropic",
  baseUrl: "https://api.anthropic.com/v1",
  authentication: { type: "bearer", apiKey: "test-key" },
  adapter: "anthropic",
  models: [],
};

interface Captured {
  body: Record<string, unknown>;
}

/** Transport that records the request body and returns a canned completion. */
function recordingTransport(response: Record<string, unknown> = {}): Transport & {
  captured: Captured | null;
} {
  const holder: Transport & { captured: Captured | null } = {
    captured: null,
    async request(_url, init) {
      holder.captured = { body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 900, output_tokens: 900 },
          ...response,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
    async stream() {
      throw new Error("not used");
    },
    abort() {},
  };
  return holder;
}

function sentMessages(transport: { captured: Captured | null }): Array<Record<string, unknown>> {
  return (transport.captured?.body.messages ?? []) as Array<Record<string, unknown>>;
}

const assistantWithCall = (id: string, name: string, args: string): Message => ({
  role: "assistant",
  content: "",
  tool_calls: [{ id, type: "function", function: { name, arguments: args } }],
});

describe("AnthropicAdapter tool messages", () => {
  it("sends the assistant tool_use block with the tool's own id", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await adapter.complete({
      model: "claude-sonnet-4-5",
      messages: [
        { role: "user", content: "weather in Paris?" },
        assistantWithCall("toolu_01ABC", "get_weather", '{"city":"Paris"}'),
      ],
    });

    const assistant = sentMessages(transport).find((m) => m.role === "assistant");
    expect(assistant).toBeDefined();
    expect(assistant?.content).toEqual([
      { type: "tool_use", id: "toolu_01ABC", name: "get_weather", input: { city: "Paris" } },
    ]);
  });

  it("answers with tool_call_id, not the tool name", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await adapter.complete({
      model: "claude-sonnet-4-5",
      messages: [
        { role: "user", content: "weather?" },
        assistantWithCall("toolu_01ABC", "get_weather", "{}"),
        { role: "tool", tool_call_id: "toolu_01ABC", name: "get_weather", content: "18C" },
      ],
    });

    const messages = sentMessages(transport);
    const result = messages
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .find((block) => (block as { type?: string }).type === "tool_result") as
      | { tool_use_id?: string; content?: string }
      | undefined;

    expect(result?.tool_use_id).toBe("toolu_01ABC");
    expect(result?.content).toBe("18C");
  });

  it("merges parallel tool results into one user turn", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await adapter.complete({
      model: "claude-sonnet-4-5",
      messages: [
        { role: "user", content: "compare" },
        {
          role: "assistant",
          content: "",
          tool_calls: [
            { id: "toolu_A", type: "function", function: { name: "weather", arguments: '{"c":"Paris"}' } },
            { id: "toolu_B", type: "function", function: { name: "weather", arguments: '{"c":"Rome"}' } },
          ],
        },
        { role: "tool", tool_call_id: "toolu_A", name: "weather", content: "18C" },
        { role: "tool", tool_call_id: "toolu_B", name: "weather", content: "24C" },
      ],
    });

    const roles = sentMessages(transport).map((m) => m.role);
    expect(roles).toEqual(["user", "assistant", "user"]);

    const userTurn = sentMessages(transport).at(-1);
    expect(Array.isArray(userTurn?.content)).toBe(true);
    expect((userTurn?.content as unknown[]).length).toBe(2);
  });

  it("refuses a tool message without tool_call_id instead of guessing", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await expect(
      adapter.complete({
        model: "claude-sonnet-4-5",
        messages: [{ role: "tool", name: "get_weather", content: "18C" } as Message],
      }),
    ).rejects.toThrow(/missing tool_call_id/);
  });

  it("rejects tool arguments that are not a JSON object", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await expect(
      adapter.complete({
        model: "claude-sonnet-4-5",
        messages: [assistantWithCall("toolu_1", "lookup", "not-json")],
      }),
    ).rejects.toThrow(/not a JSON object/);
  });
});

describe("AnthropicAdapter usage and multimodal content", () => {
  it("reports provider usage so budgets settle against real cost", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    let reported: { inputTokens?: number; outputTokens?: number } | undefined;
    await adapter.complete({
      model: "claude-sonnet-4-5",
      messages: [{ role: "user", content: "hi" }],
      onUsage: (usage) => {
        reported = usage;
      },
    });

    expect(reported).toEqual({ inputTokens: 900, outputTokens: 900 });
  });

  it("converts a data-URL image to an Anthropic base64 source", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await adapter.complete({
      model: "claude-sonnet-4-5",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "what is this?" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          ],
        },
      ],
    });

    expect(sentMessages(transport)[0].content).toEqual([
      { type: "text", text: "what is this?" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
    ]);
  });

  it("converts an http image to an Anthropic url source", async () => {
    const transport = recordingTransport();
    const adapter = new AnthropicAdapter({ provider, transport });

    await adapter.complete({
      model: "claude-sonnet-4-5",
      messages: [
        {
          role: "user",
          content: [{ type: "image_url", image_url: { url: "https://example.com/a.png" } }],
        },
      ],
    });

    expect(sentMessages(transport)[0].content).toEqual([
      { type: "image", source: { type: "url", url: "https://example.com/a.png" } },
    ]);
  });
});
