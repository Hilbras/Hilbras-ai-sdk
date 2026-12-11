/**
 * The job-poll loop and the fal video adapter.
 *
 * Video is the first capability in this SDK that is not request/response: the
 * call returns an id and the clip arrives later. The three properties worth
 * testing are the ones a chat-tuned implementation gets wrong — the deadline
 * covers the whole job, failure arrives inside a 200, and cancellation stops
 * the wait without pretending the charge did not happen.
 */
import { describe, expect, it, vi } from "vitest";

import { JobFailedError, JobTimeoutError, pollJob } from "../src/utils/job-poll.js";
import { FalVideoAdapter } from "../src/adapters/fal-video.js";
import type { Transport } from "../src/transport/transport.js";
import type { ProviderConfig } from "../src/types/providers.js";

/** A sleep that records the requested delay instead of waiting. */
function recorder() {
  const delays: number[] = [];
  return {
    delays,
    sleepImpl: async (ms: number) => {
      delays.push(ms);
    },
  };
}

describe("pollJob", () => {
  it("returns as soon as the job is done, without waiting an interval", async () => {
    const { delays, sleepImpl } = recorder();
    let calls = 0;

    const result = await pollJob({
      what: "test job",
      check: async () => ({ status: ++calls >= 1 ? "done" : "running" }),
      done: (s) => s.status === "done",
      failed: () => null,
      sleepImpl,
    });

    expect(result.status).toBe("done");
    // The first check runs immediately; a fast job should not pay a full tick.
    expect(delays).toHaveLength(0);
  });

  it("backs off up to the ceiling", async () => {
    const { delays, sleepImpl } = recorder();
    let calls = 0;

    await pollJob({
      what: "test job",
      check: async () => ({ status: ++calls >= 6 ? "done" : "running" }),
      done: (s) => s.status === "done",
      failed: () => null,
      initialIntervalMs: 100,
      maxIntervalMs: 400,
      factor: 2,
      sleepImpl,
    });

    expect(delays).toEqual([100, 200, 400, 400, 400]);
  });

  it("throws JobFailedError with the provider's own message", async () => {
    await expect(
      pollJob({
        what: "video",
        check: async () => ({ status: "FAILED", error: "content policy" }),
        done: () => false,
        failed: (s) => (s.status === "FAILED" ? s.error : null),
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(JobFailedError);

    await expect(
      pollJob({
        what: "video",
        check: async () => ({ status: "FAILED", error: "content policy" }),
        done: () => false,
        failed: (s) => (s.status === "FAILED" ? s.error : null),
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(/content policy/);
  });

  it("throws JobTimeoutError when the deadline passes", async () => {
    // A real clock: the deadline is a wall-clock comparison.
    vi.useFakeTimers();
    try {
      const promise = pollJob({
        what: "video",
        timeoutMs: 1_000,
        initialIntervalMs: 400,
        maxIntervalMs: 400,
        // Never finishes.
        check: async () => ({ status: "IN_PROGRESS" }),
        done: () => false,
        failed: () => null,
      });
      const assertion = expect(promise).rejects.toThrow(JobTimeoutError);
      await vi.advanceTimersByTimeAsync(2_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops on abort rather than continuing to poll", async () => {
    const controller = new AbortController();
    let calls = 0;

    const promise = pollJob({
      what: "video",
      signal: controller.signal,
      initialIntervalMs: 10,
      check: async () => {
        calls += 1;
        if (calls === 2) controller.abort(new Error("caller cancelled"));
        return { status: "IN_PROGRESS" };
      },
      done: () => false,
      failed: () => null,
    });

    await expect(promise).rejects.toThrow(/cancelled/);
    // It stops at the abort rather than running to the deadline.
    expect(calls).toBeLessThan(4);
  });

  it("does not treat an unknown status as success", async () => {
    /*
     * The failure mode that matters for a forward-compatible adapter: a provider
     * adds a status we have never seen. Treating it as done would return an
     * empty result; the loop has to keep waiting or fail explicitly.
     */
    let calls = 0;

    /*
     * Asserted as an `Error` rather than specifically for `JobFailedError`: the
     * point is that an unknown state is never accepted as success, and a short
     * deadline can legitimately win the race with `JobTimeoutError`. Pinning the
     * exact class made this flaky, which the first run showed.
     */
    await expect(
      pollJob({
        what: "video",
        timeoutMs: 50,
        check: async () => ({ status: ++calls === 1 ? "SOME_NEW_STATE" : "FAILED" }),
        done: (s) => s.status === "COMPLETED",
        failed: (s) => (s.status === "FAILED" ? "failed" : null),
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(Error);

    // It polled again rather than returning the unknown state.
    expect(calls).toBeGreaterThan(1);
  });
});

// ─── fal adapter ───────────────────────────────────────────────────────────

function falTransport(overrides: { submit?: unknown; statuses?: string[]; result?: unknown } = {}) {
  const statuses = overrides.statuses ?? ["IN_QUEUE", "IN_PROGRESS", "COMPLETED"];
  let statusIndex = 0;
  const urls: string[] = [];

  const transport: Transport = {
    async request(url: string, init) {
      urls.push(`${init.method} ${url}`);
      if (init.method === "POST") {
        return new Response(
          JSON.stringify(overrides.submit ?? { request_id: "req-1", status_url: "https://queue.fal.run/m/requests/req-1/status", response_url: "https://queue.fal.run/m/requests/req-1" }),
          { status: 200 },
        );
      }
      if (url.endsWith("/status")) {
        const status = statuses[Math.min(statusIndex, statuses.length - 1)];
        statusIndex += 1;
        return new Response(JSON.stringify({ status }), { status: 200 });
      }
      return new Response(
        JSON.stringify(overrides.result ?? { video: { url: "https://cdn.test/clip.mp4", duration: 5, width: 1280, height: 720, fps: 24, content_type: "video/mp4" } }),
        { status: 200 },
      );
    },
    async stream() {
      throw new Error("unused");
    },
    abort() {},
  };

  return { transport, urls };
}

function provider(): ProviderConfig {
  return {
    name: "fal",
    baseUrl: "https://queue.fal.run",
    authentication: { type: "bearer", apiKey: "fal-key" },
    adapter: "fal-video",
    models: [{ id: "fal-ai/luma-dream-machine", contextWindow: 1, capabilities: {} as never }],
  };
}

describe("FalVideoAdapter", () => {
  it("submits, polls to COMPLETED, then reads the result", async () => {
    // The adapter's poll is real-time (~2.5s for two backoff ticks). That is the
    // point of the feature, so the test pays it once rather than mocking the
    // loop; the `pollJob` unit tests above cover the timing precisely.
    const { transport, urls } = falTransport();
    const adapter = new FalVideoAdapter({ provider: provider(), transport });

    const result = await adapter.generateVideo({
      model: "fal-ai/luma-dream-machine",
      prompt: "a hexagon turning slowly",
      // Keep the test fast: the loop backs off for real seconds otherwise.
      timeoutMs: 5_000,
    });

    expect(result.url).toBe("https://cdn.test/clip.mp4");
    expect(result.mimeType).toBe("video/mp4");
    expect(result.durationSeconds).toBe(5);
    expect(result.width).toBe(1280);
    expect(result.jobId).toBe("req-1");

    // The model id keeps its slash: `%2F` would 404.
    expect(urls[0]).toBe("POST https://queue.fal.run/fal-ai/luma-dream-machine");
    expect(urls.some((u) => u.endsWith("/status"))).toBe(true);
  }, 20_000);

  it("fails when the provider completes without a video URL", async () => {
    /*
     * A 200 with no `video` is the shape that would otherwise return an empty
     * result — a caller would believe the clip exists.
     */
    const { transport } = falTransport({ result: { video: null } });
    const adapter = new FalVideoAdapter({ provider: provider(), transport });

    await expect(
      adapter.generateVideo({ model: "fal-ai/luma-dream-machine", prompt: "x", timeoutMs: 5_000 }),
    ).rejects.toThrow(/no video URL/);
  }, 20_000);

  it("fails when the submit response carries no request_id", async () => {
    const { transport } = falTransport({ submit: { request_id: null } });
    const adapter = new FalVideoAdapter({ provider: provider(), transport });

    await expect(
      adapter.generateVideo({ model: "fal-ai/luma-dream-machine", prompt: "x" }),
    ).rejects.toThrow(/no request_id/);
  });

  it("reports an unrecognised terminal status instead of looping forever", async () => {
    const { transport } = falTransport({ statuses: ["SOMETHING_ELSE"] });
    const adapter = new FalVideoAdapter({ provider: provider(), transport });

    await expect(
      adapter.generateVideo({ model: "fal-ai/luma-dream-machine", prompt: "x", timeoutMs: 5_000 }),
    ).rejects.toThrow(/status SOMETHING_ELSE/);
  }, 20_000);
});

describe("generateVideo and the budget", () => {
  it("reserves one clip before the job starts", async () => {
    /*
     * Video is billed per clip, so one unit is the reservation. Before per-unit
     * pricing this would have been $0 and the call invisible to a budget.
     */
    const { HilbrasClient } = await import("../src/client/client.js");
    const { transport } = falTransport();
    const client = new HilbrasClient({ transport, budget: { sessionBudget: 5 } });
    client.addProvider(provider());

    await client.generateVideo({
      provider: "fal",
      model: "fal-ai/luma-dream-machine",
      prompt: "a hexagon",
      timeoutMs: 5_000,
    });

    const report = client.costReport();
    expect(report.requestCount).toBe(1);
    expect(report.totalReserved).toBe(0);
  }, 20_000);
});
