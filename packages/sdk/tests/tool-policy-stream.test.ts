/**
 * Regression tests for audit finding F-5: the client-level tool admission
 * policy must be enforced by every entry point, including stream().
 */
import { describe, expect, it, vi } from "vitest";
import { HilbrasClient } from "../src/client/client.js";
import { DEFAULT_CAPABILITIES } from "../src/types/models.js";
import type { StreamChunk } from "../src/types/streams.js";
import type { Tool } from "../src/types/tools.js";

function tool(name: string): Tool {
  return {
    type: "function",
    function: { name, description: "test tool", parameters: { type: "object", properties: {}, required: [] } },
  };
}

function providerClient(): HilbrasClient {
  const client = new HilbrasClient({ config: { allowedTools: [], deniedTools: ["danger_tool"] } });
  client.addProvider({
    name: "test",
    baseUrl: "https://api.test.com/v1",
    authentication: { type: "bearer", apiKey: "test-key" },
    adapter: "openai",
    models: [
      {
        id: "gpt-4",
        contextWindow: 8192,
        maxOutputTokens: 4096,
        capabilities: DEFAULT_CAPABILITIES,
      },
    ],
  });
  return client;
}

function mockAdapter() {
  return {
    id: "openai",
    stream: vi.fn(async function* (): AsyncGenerator<StreamChunk> {
      yield { type: "text", text: "hi" };
      yield { type: "finish", reason: "stop" };
    }),
    complete: vi.fn(async () => "hi"),
  };
}

async function drain(gen: AsyncGenerator<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  for await (const chunk of gen) chunks.push(chunk);
  return chunks;
}

describe("tool policy on stream()", () => {
  it("denies a denied tool before any provider call", async () => {
    const client = providerClient();
    const adapter = mockAdapter();
    (client as unknown as { _adapters: Map<string, unknown> })._adapters.set("test", adapter);

    await expect(
      drain(
        client.stream({
          provider: "test",
          model: "gpt-4",
          messages: [{ role: "user", content: "hi" }],
          tools: [tool("danger_tool")],
        }),
      ),
    ).rejects.toThrow(/denied by policy/);

    expect(adapter.stream).not.toHaveBeenCalled();
  });

  it("admits a tool that the policy allows", async () => {
    const client = providerClient();
    const adapter = mockAdapter();
    (client as unknown as { _adapters: Map<string, unknown> })._adapters.set("test", adapter);

    const chunks = await drain(
      client.stream({
        provider: "test",
        model: "gpt-4",
        messages: [{ role: "user", content: "hi" }],
        tools: [tool("safe_tool")],
      }),
    );

    expect(adapter.stream).toHaveBeenCalledTimes(1);
    expect(chunks.some((chunk) => chunk.type === "text")).toBe(true);
  });

  it("still denies the same tool through complete()", async () => {
    const client = providerClient();
    const adapter = mockAdapter();
    (client as unknown as { _adapters: Map<string, unknown> })._adapters.set("test", adapter);

    await expect(
      client.complete({
        provider: "test",
        model: "gpt-4",
        messages: [{ role: "user", content: "hi" }],
        tools: [tool("danger_tool")],
      }),
    ).rejects.toThrow(/denied by policy/);

    expect(adapter.complete).not.toHaveBeenCalled();
  });
});
