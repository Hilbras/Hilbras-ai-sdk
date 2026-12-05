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
