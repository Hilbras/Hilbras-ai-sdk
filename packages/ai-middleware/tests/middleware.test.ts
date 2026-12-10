import type {
  LanguageModelV4,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { describe, expect, it, vi } from "vitest";
import {
  createHilbrasMiddleware,
  withHilbrasPolicies,
} from "../src/index.js";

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
      return streamResult();
    },
    ...overrides,
  } as LanguageModelV4;
}

describe("createHilbrasMiddleware", () => {
  it("injects workspace metadata into provider options", async () => {
    const middleware = createHilbrasMiddleware({
      workspaceId: "ws_1",
      budgetUsd: 2.5,
      timeoutMs: 1_000,
    });

    const params = await middleware.transformParams?.({
      type: "generate",
      params: { prompt: [] },
      model: fakeModel(),
    });

    expect(params?.providerOptions?.hilbras).toEqual({
      workspaceId: "ws_1",
      budgetUsd: 2.5,
    });
    expect(params?.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("reports usage after generate and stream", async () => {
    const onUsage = vi.fn();
    const model = withHilbrasPolicies(fakeModel(), { onUsage });

    await model.doGenerate({ prompt: [] });
    expect(onUsage).toHaveBeenLastCalledWith({ inputTokens: 5, outputTokens: 7 });

    const result = await model.doStream({ prompt: [] });
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }
    expect(onUsage).toHaveBeenLastCalledWith({ inputTokens: 5, outputTokens: 7 });
    expect(onUsage).toHaveBeenCalledTimes(2);
  });

  it("preserves the wrapped model identity", () => {
    const model = fakeModel();
    const wrapped = withHilbrasPolicies(model);

    expect(wrapped.specificationVersion).toBe("v4");
    expect(wrapped.provider).toBe("fake");
    expect(wrapped.modelId).toBe("fake-1");
    expect(wrapped.supportedUrls).toBe(model.supportedUrls);
  });

  it("aborts a call that exceeds the timeout", async () => {
    const model = fakeModel({
      async doGenerate(options) {
        await new Promise((_, reject) => {
          options.abortSignal?.addEventListener("abort", () =>
            reject(options.abortSignal?.reason),
          );
        });
        return generateResult();
      },
    });

    await expect(
      withHilbrasPolicies(model, { timeoutMs: 20 }).doGenerate({ prompt: [] }),
    ).rejects.toBeDefined();
  });

  it("reports model errors", async () => {
    const failure = new Error("provider down");
    const onError = vi.fn();
    const model = fakeModel({
      async doGenerate() {
        throw failure;
      },
    });

    await expect(
      withHilbrasPolicies(model, { onError }).doGenerate({ prompt: [] }),
    ).rejects.toBe(failure);
    expect(onError).toHaveBeenCalledWith(failure);
  });

  function modelStreaming(parts: unknown[]): LanguageModelV4 {
    return fakeModel({
      async doStream() {
        return {
          stream: new ReadableStream({
            start(controller) {
              for (const part of parts) controller.enqueue(part);
              controller.close();
            },
          }),
        } as LanguageModelV4StreamResult;
      },
    });
  }

  async function drain(model: LanguageModelV4): Promise<void> {
    const result = await model.doStream({ prompt: [] });
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }
  }

  it("reports end-of-stream usage for a normal finish", async () => {
    const onStreamEnd = vi.fn();
    await drain(withHilbrasPolicies(modelStreaming([
      { type: "text-delta", id: "t1", delta: "hi" },
      { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
    ]), { onStreamEnd }));

    expect(onStreamEnd).toHaveBeenCalledWith({
      completed: true,
      aborted: false,
      usage: { inputTokens: 5, outputTokens: 7 },
    });
  });

  it("reports a streamed error part and marks the stream incomplete", async () => {
    const onError = vi.fn();
    const onStreamEnd = vi.fn();
    await drain(withHilbrasPolicies(modelStreaming([
      { type: "text-delta", id: "t1", delta: "hi" },
      { type: "error", error: new Error("boom") },
    ]), { onError, onStreamEnd }));

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "boom" }));
    expect(onStreamEnd).toHaveBeenCalledWith({
      completed: false,
      aborted: false,
      usage: undefined,
    });
  });

  it("reports a stream that closes without a finish part", async () => {
    const onError = vi.fn();
    const onStreamEnd = vi.fn();
    await drain(withHilbrasPolicies(modelStreaming([
      { type: "text-delta", id: "t1", delta: "hi" },
    ]), { onError, onStreamEnd }));

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("without a finish part") }),
    );
    expect(onStreamEnd).toHaveBeenCalledWith({
      completed: false,
      aborted: false,
      usage: undefined,
    });
  });

  it("reports a consumer cancellation as an aborted stream", async () => {
    const onStreamEnd = vi.fn();
    const model = withHilbrasPolicies(modelStreaming([
      { type: "text-delta", id: "t1", delta: "hi" },
      { type: "text-delta", id: "t1", delta: "there" },
    ]), { onStreamEnd });
    const result = await model.doStream({ prompt: [] });
    const reader = result.stream.getReader();
    await reader.read();
    await reader.cancel();

    expect(onStreamEnd).toHaveBeenCalledWith({
      completed: false,
      aborted: true,
      usage: undefined,
    });
  });
});
