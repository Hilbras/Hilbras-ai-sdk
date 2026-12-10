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
  /** Called when the underlying model throws or streams an error part. */
  onError?: (error: unknown) => void;
  /**
   * Called exactly once when a stream terminates for any reason. `completed`
   * is false when the stream closed without a finish part (provider error,
   * mid-stream failure, or consumer cancellation), so an accounting layer can
   * distinguish a real completion from a call it must treat as unknown.
   */
  onStreamEnd?: (info: StreamEndInfo) => void;
}

export interface StreamEndInfo {
  completed: boolean;
  aborted: boolean;
  usage?: TokenUsage;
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
        let finished = false;
        let errored = false;
        let ended = false;
        let usage: TokenUsage | undefined;
        const finish = (aborted: boolean): void => {
          if (ended) return;
          ended = true;
          if (!finished && !errored) {
            options.onError?.(
              new Error(
                aborted
                  ? "stream cancelled before a finish part"
                  : "stream ended without a finish part",
              ),
            );
          }
          options.onStreamEnd?.({ completed: finished, aborted, usage });
        };
        // The Streams spec invokes `transformer.cancel` when the piped-through
        // stream is aborted, but TypeScript's DOM `Transformer` type omits it.
        const observer = new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform(part, controller) {
            if (part.type === "finish") {
              finished = true;
              usage = toTokenUsage(part.usage);
              observe(part.usage, options);
            } else if (part.type === "error") {
              errored = true;
              options.onError?.(toError(part.error));
            }
            controller.enqueue(part);
          },
          flush() {
            finish(false);
          },
          cancel() {
            finish(true);
          },
        } as Transformer<LanguageModelV4StreamPart, LanguageModelV4StreamPart> & {
          cancel: () => void;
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
  const tokens = toTokenUsage(usage);
  if (!options.onUsage || !tokens) return;
  options.onUsage(tokens);
}

function toTokenUsage(usage: LanguageModelV4Usage | undefined): TokenUsage | undefined {
  if (!usage) return undefined;
  return {
    inputTokens: usage.inputTokens.total ?? 0,
    outputTokens: usage.outputTokens.total ?? 0,
  };
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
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
