/**
 * @hilbras/sdk — tests/sse-bounded-buffer.test.ts
 *
 * Regression tests for the SSE parser DoS (v4.0.3).
 *
 * A hostile or broken upstream can send a single enormous line and never
 * terminate it. Before this fix the parser retained the whole response in
 * memory *and* re-split the retained buffer on every chunk, so a 64 MB
 * response cost O(n^2) time and unbounded heap. The parser now:
 *   - bounds a single unterminated frame (1 MiB default, configurable),
 *   - scans separators incrementally, so parsing is linear in input size.
 */

import { describe, expect, it } from "vitest";
import {
  MAX_SSE_FRAME_BYTES,
  SseFrameTooLargeError,
  splitSseFrames,
  parseSSEStream,
} from "../src/utils/sse.js";

/** Stream `bytes` of `data: AAAA...` with no frame terminator. */
function unterminated(bytes: number, chunkSize = 65536): ReadableStream<Uint8Array> {
  const chunk = new TextEncoder().encode("data: " + "A".repeat(chunkSize - 6));
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent * chunk.length >= bytes) {
        controller.close();
        return;
      }
      sent += 1;
      controller.enqueue(chunk);
    },
  });
}

/** Stream well-framed events totalling roughly `bytes`. */
function wellFramed(bytes: number): ReadableStream<Uint8Array> {
  const event = 'data: {"a":1}\n\n';
  const encoded = new TextEncoder().encode(event.repeat(Math.ceil(bytes / event.length)));
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= encoded.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoded.subarray(offset, offset + 65536));
      offset += 65536;
    },
  });
}

describe("SSE parser bounded buffer (DoS regression)", () => {
  it("fails closed on an unterminated frame instead of buffering the response", async () => {
    const consume = async (): Promise<number> => {
      let count = 0;
      for await (const _event of parseSSEStream(unterminated(8 * 1024 * 1024))) count += 1;
      return count;
    };
    await expect(consume()).rejects.toBeInstanceOf(SseFrameTooLargeError);
  });

  it("reports how much was buffered and against which limit", async () => {
    try {
      for await (const _event of parseSSEStream(unterminated(4 * 1024 * 1024))) {
        // unreachable
      }
      expect.unreachable("parser should have failed closed");
    } catch (error) {
      expect(error).toBeInstanceOf(SseFrameTooLargeError);
      const frameError = error as SseFrameTooLargeError;
      expect(frameError.limit).toBe(MAX_SSE_FRAME_BYTES);
      expect(frameError.bytes).toBeGreaterThan(MAX_SSE_FRAME_BYTES);
      expect(frameError.message).toMatch(/without a terminator/);
    }
  });

  it("honours a caller-supplied frame limit", async () => {
    await expect(
      (async () => {
        for await (const _event of parseSSEStream(unterminated(64 * 1024), { maxFrameBytes: 1024 })) {
          // unreachable
        }
      })(),
    ).rejects.toBeInstanceOf(SseFrameTooLargeError);
  });

  it("still parses frames far smaller than the limit", async () => {
    const events = [];
    for await (const event of parseSSEStream(wellFramed(256 * 1024))) events.push(event);
    expect(events.length).toBeGreaterThan(1000);
    expect(events[0]).toEqual({ event: "message", data: '{"a":1}' });
  });

  it("caps the adapter-facing splitSseFrames path too", () => {
    expect(() => splitSseFrames("", "data: " + "B".repeat(2 * 1024 * 1024))).toThrow(
      SseFrameTooLargeError,
    );
  });

  it("scales linearly rather than re-splitting the retained buffer", async () => {
    const time = async (bytes: number): Promise<number> => {
      const started = performance.now();
      let count = 0;
      for await (const _event of parseSSEStream(wellFramed(bytes))) count += 1;
      return performance.now() - started;
    };
    // Warm up so JIT compilation does not dominate the small measurement.
    await time(256 * 1024);
    const small = await time(512 * 1024);
    const large = await time(4 * 1024 * 1024);
    // 8x the input should cost roughly 8x, not 64x. Allow generous headroom
    // for GC and scheduler noise; the pre-fix implementation blew past this.
    expect(large / Math.max(small, 1)).toBeLessThan(40);
  });
});
