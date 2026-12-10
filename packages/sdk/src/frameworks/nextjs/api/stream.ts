import {
  HilbrasClient,
  type HilbrasClientConfig,
} from "../../../client/client.js";
import type { Message } from "../../../types/messages.js";
import { assertRouteAuthorization } from "../../shared/handler-core.js";
import {
  createNextResponseShim,
  type NextRequestLike,
} from "../next-runtime.js";

const NextResponse = createNextResponseShim();

export type ChatMessage = Message;

const ROLES = new Set(["system", "user", "assistant", "tool"]);
const MAX_BODY_BYTES = 1 << 20;
const MAX_MESSAGES = 200;

/**
 * Read a bounded JSON body. Next's real Request exposes `text()`; the minimal
 * request shim exposes `json()` only, so both paths are supported.
 */
async function readBoundedBody(request: NextRequestLike): Promise<Record<string, unknown>> {
  const maybeText = (request as unknown as { text?: () => Promise<string> }).text;
  let body: unknown;
  if (typeof maybeText === "function") {
    const raw = await maybeText.call(request);
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      throw new Error(`Request body exceeds the ${MAX_BODY_BYTES} byte limit`);
    }
    body = JSON.parse(raw);
  } else {
    body = await request.json();
  }
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

function parseMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) throw new Error("Request body must include a messages array");
  if (value.length > MAX_MESSAGES) {
    throw new Error(`messages must not exceed ${MAX_MESSAGES} entries`);
  }
  return value.map((message) => {
    if (typeof message !== "object" || message === null) {
      throw new Error("Each message must be an object");
    }
    const candidate = message as Record<string, unknown>;
    if (typeof candidate.role !== "string" || !ROLES.has(candidate.role)) {
      throw new Error("Message role is invalid");
    }
    if (typeof candidate.content !== "string" && candidate.content !== null && !Array.isArray(candidate.content)) {
      throw new Error("Message content is invalid");
    }
    return candidate as unknown as ChatMessage;
  });
}

function createRouteClient(options: {
  config?: HilbrasClientConfig;
  client?: HilbrasClient;
  apiKey?: string;
  provider: string;
  model: string;
}): { client: HilbrasClient; provider: string } {
  if (options.client) return { client: options.client, provider: options.provider };
  const client = new HilbrasClient(options.config);
  const provider = client.addProviderFromCatalog(
    options.provider,
    options.model,
    options.apiKey ?? process.env.HILBRAS_API_KEY ?? "",
  );
  return { client, provider };
}

export interface StreamChatOptions {
  /** HilbrasClient config (creates a new client if not provided) */
  config?: HilbrasClientConfig;
  /** Pre-existing client instance */
  client?: HilbrasClient;
  /** Catalog provider id used when this helper creates the client */
  provider: string;
  /** Default model */
  model: string;
  /** Credential for a newly created catalog-backed client */
  apiKey?: string;
  /** System prompt */
  systemPrompt?: string;
  /** Custom error handler */
  onError?: (error: Error) => Response | Promise<Response>;
  /**
   * Request-aware authentication hook. Unlike `onRequest`, this receives the
   * Request so it can read Authorization or cookies.
   */
  authorize?: (request: NextRequestLike, messages: ChatMessage[]) => void | Promise<void>;
  /** Explicit opt-in when authentication happens outside this helper. */
  allowUnauthenticated?: boolean;
  /** Called before streaming starts (message-only compatibility hook). */
  onRequest?: (messages: ChatMessage[]) => void | Promise<void>;
  /** Called after streaming completes */
  onComplete?: (messages: ChatMessage[], usage: { inputTokens: number; outputTokens: number }) => void | Promise<void>;
}

/** Create a streaming chat API route for Next.js App Router. */
export function createStreamHandler(options: StreamChatOptions) {
  assertRouteAuthorization(options, "createStreamHandler");
  const { config, client: existingClient, provider, model, systemPrompt, apiKey, onError, onRequest, onComplete, authorize } = options;
  const route = createRouteClient({ config, client: existingClient, apiKey, provider, model });

  async function POST(request: NextRequestLike) {
    try {
      const record = await readBoundedBody(request);
      const messages = parseMessages(record.messages);

      await authorize?.(request, messages);
      await onRequest?.(messages);

      const apiMessages: ChatMessage[] = [];
      if (systemPrompt) apiMessages.push({ role: "system", content: systemPrompt });
      apiMessages.push(...messages);

      const stream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();
          let inputTokens = 0;
          let outputTokens = 0;

          try {
            for await (const chunk of route.client.stream({
              messages: apiMessages,
              model,
              provider: route.provider,
              signal: request.signal,
            })) {
              if (chunk.type === "text") {
                controller.enqueue(encoder.encode(`0:${JSON.stringify(chunk.text)}\n`));
              } else if (chunk.type === "usage") {
                inputTokens = chunk.inputTokens;
                outputTokens = chunk.outputTokens;
                controller.enqueue(
                  encoder.encode(`1:${JSON.stringify({ inputTokens, outputTokens })}\n`),
                );
              } else if (chunk.type === "finish") {
                controller.enqueue(encoder.encode(`2:${JSON.stringify(chunk.reason)}\n`));
              }
            }
            await onComplete?.(messages, { inputTokens, outputTokens });
          } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            await onError?.(error);
            controller.enqueue(encoder.encode(`3:${JSON.stringify("stream_failed")}\n`));
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
        },
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (onError) return onError(error);
      return NextResponse.json({ error: "Request failed" }, { status: 400 });
    }
  }

  return { POST };
}

export interface StreamCompletionOptions {
  config?: HilbrasClientConfig;
  client?: HilbrasClient;
  provider: string;
  model: string;
  apiKey?: string;
  systemPrompt?: string;
  onError?: (error: Error) => Response | Promise<Response>;
  /** Request-aware authentication hook (the completion variant had none). */
  authorize?: (request: NextRequestLike, prompt: string) => void | Promise<void>;
  /** Explicit opt-in when authentication happens outside this helper. */
  allowUnauthenticated?: boolean;
}

/** Create a streaming text-completion API route. */
export function createStreamCompletionHandler(options: StreamCompletionOptions) {
  assertRouteAuthorization(options, "createStreamCompletionHandler");
  const { config, client: existingClient, provider, model, systemPrompt, apiKey, onError, authorize } = options;
  const route = createRouteClient({ config, client: existingClient, apiKey, provider, model });

  async function POST(request: NextRequestLike) {
    try {
      const record = await readBoundedBody(request);
      if (typeof record.prompt !== "string" || !record.prompt.trim()) {
        throw new Error("Request body must include a non-empty prompt");
      }
      if (record.prompt.length > MAX_BODY_BYTES) {
        throw new Error("Prompt is too large");
      }
      await authorize?.(request, record.prompt);
      const apiMessages: ChatMessage[] = [];
      if (systemPrompt) apiMessages.push({ role: "system", content: systemPrompt });
      apiMessages.push({ role: "user", content: record.prompt });

      const stream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();
          try {
            for await (const chunk of route.client.stream({
              messages: apiMessages,
              model,
              provider: route.provider,
              signal: request.signal,
            })) {
              if (chunk.type === "text") controller.enqueue(encoder.encode(chunk.text));
            }
          } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            await onError?.(error);
            controller.enqueue(encoder.encode("stream_failed"));
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (onError) return onError(error);
      return NextResponse.json({ error: "Request failed" }, { status: 400 });
    }
  }

  return { POST };
}
