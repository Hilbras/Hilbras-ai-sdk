import type {
  LanguageModelV4,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import { describe, expect, it, vi } from "vitest";
import { createHilbrasMiddleware } from "../src/index.js";

const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 7, text: 7, reasoning: 0 },
};

function generateResult(text = "hello"): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage,
    warnings: [],
  } as LanguageModelV4GenerateResult;
}

function streamResult(): LanguageModelV4StreamResult {
  return {
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "text-delta", id: "t1", delta: "hi" });
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "stop", raw: "stop" },
          usage,
        });
        controller.close();
      },
    }),
  } as LanguageModelV4StreamResult;
}

function fakeModel(captured: { options?: unknown }): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "fake",
    modelId: "fake-1",
    supportedUrls: {},
    async doGenerate(options) {
      captured.options = options;
      return generateResult();
    },
    async doStream() {
      return streamResult();
    },
  } as LanguageModelV4;
}

describe("createHilbrasMiddleware with ai/wrapLanguageModel", () => {
  it("runs inside the official wrapper and forwards policy metadata", async () => {
    const captured: { options?: unknown } = {};
    const onUsage = vi.fn();

    const model = wrapLanguageModel({
      model: fakeModel(captured),
      middleware: createHilbrasMiddleware({ workspaceId: "ws_1", onUsage }),
    });

    const result = await model.doGenerate({ prompt: [] });

    expect(result.content).toEqual([{ type: "text", text: "hello" }]);
    expect((captured.options as { providerOptions?: { hilbras?: unknown } }).providerOptions?.hilbras).toEqual({
      workspaceId: "ws_1",
    });
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 5, outputTokens: 7 });
  });

  it("observes usage while streaming through the official wrapper", async () => {
    const onUsage = vi.fn();
    const model = wrapLanguageModel({
      model: fakeModel({}),
      middleware: createHilbrasMiddleware({ onUsage }),
    });

    const result = await model.doStream({ prompt: [] });
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }

    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 5, outputTokens: 7 });
  });
});
