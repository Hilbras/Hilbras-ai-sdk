import type { GenerateParams } from "@hilbras/sdk";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";
import { createAiSdkProvider } from "../src/index.js";

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 4, text: 4, reasoning: 0 },
};

function generateResult(text = "hello"): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage,
    warnings: [],
  } as LanguageModelV4GenerateResult;
}

function streamResult(parts: unknown[]): LanguageModelV4StreamResult {
  return {
    stream: new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    }),
  } as LanguageModelV4StreamResult;
}

function fakeModel(overrides: Partial<LanguageModelV4> = {}): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "fake",
    modelId: "fake-1",
    supportedUrls: {},
    async doGenerate() {
      return generateResult();
    },
    async doStream() {
      return streamResult([
        { type: "text-delta", id: "t1", delta: "he" },
        { type: "text-delta", id: "t1", delta: "llo" },
        { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
      ]);
    },
    ...overrides,
  } as LanguageModelV4;
}

const params: GenerateParams = {
  model: "fake-1",
  messages: [
    { role: "system", content: "sys" },
    { role: "user", content: "hi" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: { name: "lookup", arguments: '{"q":"x"}' },
        },
      ],
    },
    { role: "tool", content: '{"ok":true}', tool_call_id: "call_1", name: "lookup" },
  ],
  tools: [
    {
      type: "function",
      function: {
        name: "lookup",
        description: "look things up",
        parameters: { type: "object", properties: { q: { type: "string" } } },
      },
    },
  ],
};

describe("createAiSdkProvider", () => {
  it("maps the engine prompt and tools onto LanguageModelV4", async () => {
    let captured: LanguageModelV4CallOptions | undefined;
    const model = fakeModel({
      async doGenerate(options) {
        captured = options;
        return generateResult();
      },
    });

    await createAiSdkProvider(model).complete(params);

    expect(captured?.prompt).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: [{ type: "text", text: "hi" }] },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: { q: "x" } },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "lookup",
            output: { type: "text", value: '{"ok":true}' },
          },
        ],
      },
    ]);
    expect(captured?.tools?.[0]).toMatchObject({ type: "function", name: "lookup" });
  });

  it("collects text and usage from doGenerate", async () => {
    const usages: unknown[] = [];
    const result = await createAiSdkProvider(fakeModel()).complete({
      ...params,
      onUsage: (value) => usages.push(value),
    });

    expect(result).toBe("hello");
    expect(usages).toEqual([{ inputTokens: 3, outputTokens: 4 }]);
  });

  it("maps LanguageModelV4 stream parts onto engine chunks", async () => {
    const chunks = [];
    for await (const chunk of createAiSdkProvider(fakeModel()).stream(params)) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      { type: "text", text: "he" },
      { type: "text", text: "llo" },
      { type: "finish", reason: "stop" },
      { type: "usage", inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    ]);
  });
});

/**
 * Audit finding F-3: the spec sequence emits tool-input-* and then a
 * tool-call part carrying the authoritative JSON input. The bridge must
 * finalize exactly once, with that input, and keep parallel calls distinct.
 */
function toolModel(parts: unknown[]): LanguageModelV4 {
  return fakeModel({
    async doStream() {
      return streamResult([
        ...parts,
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
      ]);
    },
  });
}

async function collectToolChunks(model: LanguageModelV4): Promise<Array<Record<string, unknown>>> {
  const chunks: Array<Record<string, unknown>> = [];
  for await (const chunk of createAiSdkProvider(model).stream(params)) {
    if (chunk.type === "tool_call") chunks.push(chunk as unknown as Record<string, unknown>);
  }
  return chunks;
}

describe("tool-call mapping", () => {
  it("finalizes one tool call once with its authoritative input", async () => {
    const chunks = await collectToolChunks(
      toolModel([
        { type: "tool-input-start", id: "call_1", toolName: "delete_file" },
        { type: "tool-input-delta", id: "call_1", delta: '{"path":"/data/report.txt"}' },
        { type: "tool-input-end", id: "call_1" },
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "delete_file",
          input: '{"path":"/data/report.txt"}',
        },
      ]),
    );

    const done = chunks.filter((chunk) => chunk.done === true);
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ id: "call_1", name: "delete_file", index: 0 });
    // The deltas already carry the arguments; repeating them on the done
    // chunk would double-encode the JSON in the engine accumulator.
    expect(done[0].argumentsDelta).toBeUndefined();
    expect(
      chunks
        .filter((chunk) => chunk.done !== true)
        .map((chunk) => chunk.argumentsDelta ?? "")
        .join(""),
    ).toBe('{"path":"/data/report.txt"}');
  });

  it("keeps parallel tool calls at distinct indices", async () => {
    const chunks = await collectToolChunks(
      toolModel([
        { type: "tool-input-start", id: "call_1", toolName: "delete_file" },
        { type: "tool-input-start", id: "call_2", toolName: "get_weather" },
        { type: "tool-input-delta", id: "call_1", delta: '{"path":"/data/a.txt"}' },
        { type: "tool-input-delta", id: "call_2", delta: '{"city":"Paris"}' },
        { type: "tool-input-end", id: "call_1" },
        { type: "tool-input-end", id: "call_2" },
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "delete_file",
          input: '{"path":"/data/a.txt"}',
        },
        {
          type: "tool-call",
          toolCallId: "call_2",
          toolName: "get_weather",
          input: '{"city":"Paris"}',
        },
      ]),
    );

    const done = chunks.filter((chunk) => chunk.done === true);
    expect(done).toHaveLength(2);
    expect(done.map((chunk) => chunk.index).sort()).toEqual([0, 1]);
    const deltaFor = (id: string) =>
      chunks
        .filter((chunk) => chunk.id === id && chunk.done !== true)
        .map((chunk) => chunk.argumentsDelta ?? "")
        .join("");
    expect(deltaFor("call_1")).toBe('{"path":"/data/a.txt"}');
    expect(deltaFor("call_2")).toBe('{"city":"Paris"}');
  });

  it("finalizes a tool-call-only provider with its input", async () => {
    const chunks = await collectToolChunks(
      toolModel([
        {
          type: "tool-call",
          toolCallId: "call_9",
          toolName: "delete_file",
          input: '{"path":"/data/b.txt"}',
        },
      ]),
    );

    expect(chunks.filter((chunk) => chunk.done === true)).toHaveLength(1);
    expect(chunks.find((chunk) => chunk.done === true)).toMatchObject({
      argumentsDelta: '{"path":"/data/b.txt"}',
    });
  });

  it("finalizes an input without a tool-call part when the stream finishes", async () => {
    const chunks = await collectToolChunks(
      toolModel([
        { type: "tool-input-start", id: "call_3", toolName: "delete_file" },
        { type: "tool-input-delta", id: "call_3", delta: '{"path":"/data/c.txt"}' },
        { type: "tool-input-end", id: "call_3" },
      ]),
    );

    const done = chunks.filter((chunk) => chunk.done === true);
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ id: "call_3" });
  });

  it("does not dispatch a provider-executed tool locally", async () => {
    const chunks = await collectToolChunks(
      toolModel([
        { type: "tool-input-start", id: "call_4", toolName: "web_search", providerExecuted: true },
        { type: "tool-input-end", id: "call_4" },
        {
          type: "tool-call",
          toolCallId: "call_4",
          toolName: "web_search",
          input: "{}",
          providerExecuted: true,
        },
      ]),
    );

    expect(chunks).toHaveLength(0);
  });
});
