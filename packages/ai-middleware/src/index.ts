import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
  LanguageModelV4Usage,
} from "@ai-sdk/provider";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface HilbrasPolicyOptions {
  /** Workspace attached to usage and audit records. */
  workspaceId?: string;
  /** Budget ceiling in USD forwarded to downstream policy layers. */
  budgetUsd?: number;
  /** Per-call timeout; the request is aborted when it elapses. */
  timeoutMs?: number;
  /** Called once per generate or stream completion with token counts. */
  onUsage?: (usage: TokenUsage) => void;
  /** Called when the underlying model throws. */
  onError?: (error: unknown) => void;
}

export function createHilbrasMiddleware(
  options: HilbrasPolicyOptions = {},
): LanguageModelV4Middleware {
  return {
    specificationVersion: "v4",

    async transformParams({ params }) {
      return {
        ...params,
        providerOptions: withMetadata(params.providerOptions, options),
        abortSignal: mergeSignals([
          params.abortSignal,
          timeoutSignal(options.timeoutMs),
        ]),
      };
    },

    async wrapGenerate({ doGenerate }) {
      try {
        const result = await doGenerate();
        observe(result.usage, options);
        return result;
      } catch (error) {
        options.onError?.(error);
        throw error;
      }
    },

    async wrapStream({ doStream }) {
      try {
        const result = await doStream();
        const observer = new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform(part, controller) {
            if (part.type === "finish") observe(part.usage, options);
            controller.enqueue(part);
          },
        });
        return { ...result, stream: result.stream.pipeThrough(observer) };
      } catch (error) {
        options.onError?.(error);
        throw error;
      }
    },
  };
}

/**
 * Apply the Hilbras policy middleware directly to a LanguageModelV4.
 * Equivalent to `wrapLanguageModel({ model, middleware: createHilbrasMiddleware(options) })`
 * without requiring the `ai` package.
 */
export function withHilbrasPolicies(
  model: LanguageModelV4,
  options: HilbrasPolicyOptions = {},
): LanguageModelV4 {
  const middleware = createHilbrasMiddleware(options);

  async function transform(
    params: LanguageModelV4CallOptions,
    type: "generate" | "stream",
  ): Promise<LanguageModelV4CallOptions> {
    return middleware.transformParams
      ? middleware.transformParams({ params, type, model })
      : params;
  }

  return {
    specificationVersion: "v4",
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,

    async doGenerate(params: LanguageModelV4CallOptions): Promise<LanguageModelV4GenerateResult> {
      const transformed = await transform(params, "generate");
      const doGenerate = () => model.doGenerate(transformed);
      const doStream = () => model.doStream(transformed);
      return middleware.wrapGenerate
        ? middleware.wrapGenerate({ doGenerate, doStream, params: transformed, model })
        : doGenerate();
    },

    async doStream(params: LanguageModelV4CallOptions): Promise<LanguageModelV4StreamResult> {
      const transformed = await transform(params, "stream");
      const doGenerate = () => model.doGenerate(transformed);
      const doStream = () => model.doStream(transformed);
      return middleware.wrapStream
        ? middleware.wrapStream({ doGenerate, doStream, params: transformed, model })
        : doStream();
    },
  };
}

function withMetadata(
  providerOptions: LanguageModelV4CallOptions["providerOptions"],
  options: HilbrasPolicyOptions,
): LanguageModelV4CallOptions["providerOptions"] {
  const metadata: Record<string, string | number> = {};
  if (options.workspaceId) metadata.workspaceId = options.workspaceId;
  if (options.budgetUsd !== undefined) metadata.budgetUsd = options.budgetUsd;
  if (Object.keys(metadata).length === 0) return providerOptions;
  return { ...providerOptions, hilbras: metadata };
}

function observe(
  usage: LanguageModelV4Usage | undefined,
  options: HilbrasPolicyOptions,
): void {
  if (!options.onUsage || !usage) return;
  options.onUsage({
    inputTokens: usage.inputTokens.total ?? 0,
    outputTokens: usage.outputTokens.total ?? 0,
  });
}

function timeoutSignal(timeoutMs: number | undefined): AbortSignal | undefined {
  if (timeoutMs === undefined || timeoutMs <= 0) return undefined;
  if (typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") {
    return undefined;
  }
  return AbortSignal.timeout(timeoutMs);
}

function mergeSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const active = signals.filter((signal): signal is AbortSignal => signal !== undefined);
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  if (typeof AbortSignal.any === "function") return AbortSignal.any(active);

  const controller = new AbortController();
  for (const signal of active) {
    signal.addEventListener("abort", () => controller.abort(signal.reason), {
      once: true,
    });
  }
  return controller.signal;
}
