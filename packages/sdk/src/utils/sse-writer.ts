/**
 * @hilbras/sdk — SSE Writer
 *
 * Server-side utility for writing UIProtocolMessage SSE events to a Response stream.
 * Converts StreamChunk objects from adapters into the wire format expected by useChat hooks.
 *
 * Wire format:
 *   data: {"type":"message_start","messageId":"msg_1"}\n\n
 *   data: {"type":"text_delta","text":"Hello"}\n\n
 *   data: {"type":"tool_call_start","id":"call_1","name":"get_weather"}\n\n
 *   data: {"type":"tool_call_delta","id":"call_1","args":"{\"city\":"}\n\n
 *   data: {"type":"tool_call_end","id":"call_1"}\n\n
 *   data: {"type":"message_end","usage":{...}}\n\n
 *   data: [DONE]\n\n
 */

import type { StreamChunk } from "../types/streams.js";
import type { UIProtocolMessage } from "../types/ui-protocol.js";

/** Client-safe stream failure text; the real error goes to `onError`. */
const STREAM_ERROR_MESSAGE = "The model stream failed. Check the server logs for details.";

/** Options for the SSE writer */
export interface SSEWriterOptions {
  /** Whether to include reasoning deltas in the stream (default: false) */
  includeReasoning?: boolean;
  /** Whether to include data events in the stream (default: true) */
  includeData?: boolean;
  /** Whether to include annotation events in the stream (default: true) */
  includeAnnotations?: boolean;
  /**
   * Called when the stream fails after the response headers were already sent.
   *
   * A streaming provider call runs lazily *through* this iterable, so its
   * failure surfaces here rather than at the route handler. The client gets a
   * fixed message — a provider error body must not reach it — so this is the
   * only place the real error can be reported.
   */
  onError?: (error: unknown) => void;
}

/**
 * Create a ReadableStream that yields SSE-encoded Uint8Array chunks
 * from an async iterable of StreamChunk objects.
 *
 * @example
 *   const chunks = client.streamText({ messages, tools, maxSteps: 3 });
 *   const sseStream = createSSEStream(chunks);
 *   return new Response(sseStream, {
 *     headers: { "Content-Type": "text/event-stream" },
 *   });
 */
export function createSSEStream(
  chunks: AsyncIterable<StreamChunk>,
  options?: SSEWriterOptions,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const includeReasoning = options?.includeReasoning ?? false;
  const includeData = options?.includeData ?? true;
  const includeAnnotations = options?.includeAnnotations ?? true;

  return new ReadableStream({
    async start(controller) {
      try {
        // Write message_start
        const messageId = `msg_${Date.now()}`;
        writeEvent(controller, encoder, { type: "message_start", messageId });

        // Accumulate tool calls across deltas
        const pendingToolCalls = new Map<string, { name: string; argsBuffer: string }>();

        for await (const chunk of chunks) {
          switch (chunk.type) {
            case "text":
              writeEvent(controller, encoder, { type: "text_delta", text: chunk.text });
              break;

            case "reasoning":
              if (includeReasoning) {
                writeEvent(controller, encoder, { type: "reasoning_delta", text: chunk.text });
              }
              break;

            case "tool_call": {
              const id = chunk.id;
              if (!pendingToolCalls.has(id)) {
                pendingToolCalls.set(id, { name: chunk.name ?? "unknown", argsBuffer: "" });
                writeEvent(controller, encoder, { type: "tool_call_start", id, name: chunk.name ?? "unknown" });
              }
              const pending = pendingToolCalls.get(id)!;
              if (chunk.name) pending.name = chunk.name;
              if (chunk.argumentsDelta) {
                pending.argsBuffer += chunk.argumentsDelta;
                writeEvent(controller, encoder, { type: "tool_call_delta", id, args: chunk.argumentsDelta });
              }
              if (chunk.done) {
                writeEvent(controller, encoder, { type: "tool_call_end", id });
                pendingToolCalls.delete(id);
              }
              break;
            }

            case "usage":
              writeEvent(controller, encoder, {
                type: "message_end",
                usage: {
                  inputTokens: chunk.inputTokens,
                  outputTokens: chunk.outputTokens,
                  totalTokens: chunk.totalTokens,
                },
              });
              break;

            case "error":
              writeEvent(controller, encoder, { type: "error", error: STREAM_ERROR_MESSAGE });
              break;

            case "data":
              if (includeData) {
                writeEvent(controller, encoder, { type: "data", data: chunk.data });
              }
              break;

            case "annotation":
              if (includeAnnotations) {
                writeEvent(controller, encoder, {
                  type: "annotation",
                  annotation: {
                    type: chunk.annotationType,
                    data: chunk.data,
                    range: chunk.range,
                  },
                });
              }
              break;

          case "finish":
            // Yield finish chunk as-is for advanced consumers
            break;

          case "performance":
            // Performance metrics are internal, not sent to client
            break;
        }
      }

        // Flush any remaining pending tool calls
        for (const [id] of pendingToolCalls) {
          writeEvent(controller, encoder, { type: "tool_call_end", id });
        }

        // Write done terminator
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (err) {
        options?.onError?.(err);
        // Write error event if stream is still writable. The client message is
        // deliberately fixed: the raw error can carry provider response text
        // (a 401 body, an upstream trace), which must not reach the browser.
        try {
          writeEvent(controller, encoder, {
            type: "error",
            error: STREAM_ERROR_MESSAGE,
          });
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        } catch {
          // Stream may already be closed
        }
        controller.close();
      }
    },
  });
}

/**
 * Write a single UIProtocolMessage as an SSE event to the controller.
 */
function writeEvent(
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
  message: UIProtocolMessage,
): void {
  const data = JSON.stringify(message);
  controller.enqueue(encoder.encode(`data: ${data}\n\n`));
}

/**
 * Create a Response object with SSE headers for streaming.
 *
 * @example
 *   const chunks = client.streamText({ messages });
 *   return createSSEResponse(chunks);
 */
export function createSSEResponse(
  chunks: AsyncIterable<StreamChunk>,
  options?: SSEWriterOptions,
): Response {
  const stream = createSSEStream(chunks, options);
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "Connection": "keep-alive",
    },
  });
}

/**
 * Create a ReadableStream that yields SSE-encoded object_delta events
 * from an async iterable of StreamObjectChunk objects.
 *
 * @example
 *   const chunks = client.streamObject({ messages, schema });
 *   const sseStream = createObjectSSEStream(chunks);
 *   return new Response(sseStream, {
 *     headers: { "Content-Type": "text/event-stream" },
 *   });
 */
export function createObjectSSEStream(
  chunks: AsyncIterable<{ type: "object_delta"; partialObject: unknown } | StreamChunk>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of chunks) {
          if (chunk.type === "object_delta") {
            writeEvent(controller, encoder, {
              type: "object_delta",
              partialObject: chunk.partialObject as Record<string, unknown>,
            });
          } else {
            // Forward StreamChunk events through the standard protocol
            switch (chunk.type) {
              case "text":
                writeEvent(controller, encoder, { type: "text_delta", text: chunk.text });
                break;
              case "usage":
                writeEvent(controller, encoder, {
                  type: "message_end",
                  usage: {
                    inputTokens: chunk.inputTokens,
                    outputTokens: chunk.outputTokens,
                    totalTokens: chunk.totalTokens,
                  },
                });
                break;
              case "error":
                writeEvent(controller, encoder, { type: "error", error: STREAM_ERROR_MESSAGE });
                break;
            }
          }
        }

        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch {
        try {
          writeEvent(controller, encoder, {
            type: "error",
            // Never forward raw error text: it can contain the provider status,
            // organisation id and upstream response body.
            error: STREAM_ERROR_MESSAGE,
          });
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        } catch {
          // Stream may already be closed
        }
        controller.close();
      }
    },
  });
}

/**
 * Create a Response object with SSE headers for object streaming.
 */
export function createObjectSSEResponse(
  chunks: AsyncIterable<{ type: "object_delta"; partialObject: unknown } | StreamChunk>,
): Response {
  const stream = createObjectSSEStream(chunks);
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "Connection": "keep-alive",
    },
  });
}
