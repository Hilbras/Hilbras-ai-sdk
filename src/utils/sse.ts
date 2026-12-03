/**
 * @hilbras/sdk — SSE (Server-Sent Events) Parser
 *
 * Utilities for parsing SSE streams into structured events.
 * Useful for consuming SSE endpoints directly or building custom adapters.
 *
 * Usage:
 *   import { parseJsonEventStream, parseSSEStream } from "@hilbras/sdk";
 *
 *   // Parse a ReadableStream of SSE events
 *   for await (const event of parseSSEStream(response.body)) {
 *     console.log(event.event, event.data);
 *   }
 *
 *   // Parse SSE and auto-parse JSON data
 *   for await (const data of parseJsonEventStream(response.body)) {
 *     console.log(data); // parsed JSON object
 *   }
 */

/** A parsed SSE event */
export interface SSEEvent {
  /** Event type (from "event:" field, defaults to "message") */
  event: string;
  /** Raw data string */
  data: string;
  /** Event ID (from "id:" field, if present) */
  id?: string;
  /** Retry interval (from "retry:" field, if present) */
  retry?: number;
}

/**
 * Parse a ReadableStream<Uint8Array> into SSE events.
 * Handles multi-line data fields and optional fields.
 *
 * @example
 *   const events = parseSSEStream(response.body);
 *   for await (const event of events) {
 *     if (event.event === "message") {
 *       const data = JSON.parse(event.data);
 *       processMessage(data);
 *     }
 *   }
 */
export interface ParseSSEOptions {
  /**
   * Maximum bytes retained for a single unterminated frame.
   * Defaults to {@link MAX_SSE_FRAME_BYTES} (1 MiB). Raise it for providers
   * that legitimately emit very large single frames (e.g. inline media).
   */
  maxFrameBytes?: number;
}

export async function* parseSSEStream(
  stream: ReadableStream<Uint8Array>,
  options: ParseSSEOptions = {},
): AsyncGenerator<SSEEvent> {
  const maxFrameBytes = options.maxFrameBytes ?? MAX_SSE_FRAME_BYTES;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Scan incrementally for frame boundaries instead of re-splitting the
      // whole retained buffer on every chunk (which cost O(n^2) over a
      // response). CRLF, LF and CR-only boundaries are all recognised.
      let start = 0;
      for (;;) {
        const sep = findFrameSeparator(buffer, start);
        if (sep === -1) break;
        const block = buffer.slice(start, sep.start);
        start = sep.end;
        if (!block.trim()) continue;
        const event = parseSSEBlock(block);
        if (event) yield event;
      }

      buffer = start === 0 ? buffer : buffer.slice(start);
      if (buffer.length > maxFrameBytes) {
        throw new SseFrameTooLargeError(buffer.length, maxFrameBytes);
      }
    }

    // Process remaining buffer
    if (buffer.trim()) {
      const event = parseSSEBlock(buffer);
      if (event) yield event;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Parse a single SSE block (between double newlines) into an event.
 */
function parseSSEBlock(block: string): SSEEvent | null {
  const lines = block.split("\n");
  let event = "message";
  let data = "";
  let id: string | undefined;
  let retry: number | undefined;

  for (const rawLine of lines) {
    // Strip a trailing CR so CRLF streams parse the same as LF.
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const field = line.split(":", 1)[0];
    // The spec makes the space after the colon optional.
    const value = line.slice(field.length + 1).replace(/^ /, "");

    if (field === "data") {
      data += (data ? "\n" : "") + value;
    } else if (field === "event") {
      event = value.trim();
    } else if (field === "id") {
      id = value.trim();
    } else if (field === "retry") {
      const n = parseInt(value.trim(), 10);
      if (!isNaN(n)) retry = n;
    }
  }

  // Empty data means skip this event (except for comments)
  if (!data && !id) return null;

  return { event, data, id, retry };
}

/** One complete SSE event, in the shape the adapters consume. */
export interface SseFrame {
  /** Concatenated `data:` payload, with the `data:` prefix removed. */
  data: string;
  /** `event:` field value, or "" when the event carried none. */
  event: string;
}

function splitFrame(block: string): SseFrame {
  let data = "";
  let event = "";

  for (const rawLine of block.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith("data:")) {
      const value = line.slice(5).replace(/^ /, "");
      data += (data ? "\n" : "") + value;
    } else if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    }
  }

  return { data, event };
}

/**
 * Largest amount of unterminated SSE data we will buffer for a single frame.
 *
 * A frame is a line of JSON from the provider; real ones are kilobytes. The
 * bound exists because a hostile or broken upstream can send one enormous
 * line and never terminate it: without a cap the parser retains the whole
 * response in memory and, because the retained buffer is rescanned on every
 * chunk, parse time grows quadratically with response size.
 */
export const MAX_SSE_FRAME_BYTES = 1 << 20; // 1 MiB

/** Error raised when a single SSE frame exceeds {@link MAX_SSE_FRAME_BYTES}. */
export class SseFrameTooLargeError extends Error {
  constructor(public readonly bytes: number, public readonly limit: number) {
    super(
      `SSE frame exceeded ${limit} bytes without a terminator (${bytes} buffered); ` +
        `the upstream stream is malformed or hostile`,
    );
    this.name = "SseFrameTooLargeError";
  }
}

/**
 * Append a decoded chunk to `buffer` and return the SSE events it completes,
 * advancing `buffer` past them.
 *
 * Shared by the adapters, which each hand-rolled this loop. Their copies shared
 * three defects: CRLF framing never matched (a CRLF upstream produced nothing
 * and grew the buffer for the whole response), `data:` without a space was
 * rejected, and a `data:` payload split over several lines kept only the last.
 *
 * Scanning is incremental: only the region after the last emitted frame is
 * examined, so feeding N bytes of well-framed events costs O(N) rather than
 * re-splitting the retained buffer for every chunk. Unterminated data is
 * bounded by {@link MAX_SSE_FRAME_BYTES} and fails closed beyond it.
 */
export function splitSseFrames(
  buffer: string,
  chunk: string,
  maxFrameBytes: number = MAX_SSE_FRAME_BYTES,
): { buffer: string; frames: SseFrame[] } {
  const combined = buffer + chunk;
  const frames: SseFrame[] = [];

  // Walk separators forwards with indexOf instead of split(), which would
  // allocate a substring for every part of the retained buffer on each chunk.
  let start = 0;
  for (;;) {
    const sep = findFrameSeparator(combined, start);
    if (sep === -1) break;
    const part = combined.slice(start, sep.start);
    start = sep.end;
    if (!part.trim()) continue;
    frames.push(splitFrame(part));
  }

  const rest = start === 0 ? combined : combined.slice(start);
  if (rest.length > maxFrameBytes) {
    throw new SseFrameTooLargeError(rest.length, maxFrameBytes);
  }

  return { buffer: rest, frames };
}

/**
 * Length of the line break starting at `index`, or 0 if none starts there.
 * Recognises `\r\n` (2), `\n` (1) and bare `\r` (1).
 */
function lineBreakLength(text: string, index: number): number {
  const code = text.charCodeAt(index);
  if (code === 13) return text.charCodeAt(index + 1) === 10 ? 2 : 1;
  if (code === 10) return 1;
  return 0;
}

/**
 * Find the next blank-line frame separator at or after `from`.
 *
 * A frame ends at a line break immediately followed by another line break, so
 * `\n\n`, `\r\n\r\n`, `\r\n\n`, `\n\r\n` and CR-only `\r\r` all terminate a
 * frame. Matching on the pair (rather than a fixed literal) is what makes a
 * CRLF upstream work; the previous `/\r?\n\r?\n/` split silently matched
 * nothing for `\r\n\r\n` because `\r?\n\r?\n` consumed only one CRLF pair.
 */
function findFrameSeparator(
  text: string,
  from: number,
): { start: number; end: number } | -1 {
  for (let i = from; i < text.length; i++) {
    const first = lineBreakLength(text, i);
    if (first === 0) continue;
    const second = lineBreakLength(text, i + first);
    if (second === 0) continue;
    return { start: i, end: i + first + second };
  }
  return -1;
}

/**
 * Parse SSE stream and auto-parse JSON data.
 * Yields parsed JSON objects for each event with JSON data.
 *
 * @example
 *   const stream = parseJsonEventStream(response.body);
 *   for await (const data of stream) {
 *     if (data.type === "text") {
 *       processText(data.text);
 *     }
 *   }
 */
export async function* parseJsonEventStream<T = unknown>(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<{ event: string; data: T; id?: string }> {
  for await (const sseEvent of parseSSEStream(stream)) {
    try {
      const data = JSON.parse(sseEvent.data) as T;
      yield { event: sseEvent.event, data, id: sseEvent.id };
    } catch {
      // Skip events with non-JSON data
      continue;
    }
  }
}

/**
 * Collect all events from an SSE stream into an array.
 * Useful for testing or when you need all events at once.
 *
 * @example
 *   const events = await collectSSEEvents(response.body);
 *   console.log(`Received ${events.length} events`);
 */
export async function collectSSEEvents(
  stream: ReadableStream<Uint8Array>,
): Promise<SSEEvent[]> {
  const events: SSEEvent[] = [];
  for await (const event of parseSSEStream(stream)) {
    events.push(event);
  }
  return events;
}

/**
 * Find the first event matching a given event type.
 *
 * @example
 *   const message = await findSSEEvent(response.body, "message");
 *   if (message) {
 *     const data = JSON.parse(message.data);
 *   }
 */
export async function findSSEEvent(
  stream: ReadableStream<Uint8Array>,
  eventType: string,
): Promise<SSEEvent | null> {
  for await (const event of parseSSEStream(stream)) {
    if (event.event === eventType) return event;
  }
  return null;
}
