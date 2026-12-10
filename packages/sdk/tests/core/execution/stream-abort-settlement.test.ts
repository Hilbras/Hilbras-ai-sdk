/**
 * @hilbras/sdk — Caller-abort settlement (audit lead N-6)
 *
 * When a caller aborts after the provider already delivered a chunk, the
 * request is not free: the reservation must settle at the pre-flight estimate
 * instead of being refunded. A pre-dispatch failure still releases.
 */

import { describe, expect, it, vi } from "vitest";
import { BudgetTracker } from "../../../src/cost/tracker.js";
import { RequestExecutor } from "../../../src/core/execution/request-executor.js";
import { RequestPipeline } from "../../../src/core/execution/request-pipeline.js";
import type { AdapterPort, BudgetPort } from "../../../src/core/execution/ports.js";
import type { ResolvedPolicy } from "../../../src/types/policy.js";
import type { Message } from "../../../src/types/messages.js";

const model = "model";
const messages: Message[] = [{ role: "user", content: "hello" }];

function policy(overrides: Partial<ResolvedPolicy> = {}): ResolvedPolicy {
  return {
    allowFallback: false,
    maxFallbackCost: null,
    retry: { maxRetries: 0, retryableStatuses: new Set(), retryableNetworkErrors: false },
    backoff: { baseDelayMs: 1, maxDelayMs: 1, jitter: 0 },
    timeout: { requestTimeoutMs: 0 },
    circuitBreaker: { enabled: false, failureThreshold: 2, successThreshold: 1, timeoutMs: 10, halfOpenMaxCalls: 1 },
    ...overrides,
  };
}

function setup(stream: AdapterPort["stream"], resolved = policy()) {
  const adapter = { id: "test-adapter", complete: vi.fn(), stream: vi.fn(stream) };
  const executor = new RequestExecutor({
    policy: { resolve: () => resolved },
    circuitBreakers: {
      getOrCreate: () => ({
        stats: { failureCount: 0 },
        isAvailable: () => true,
        recordSuccess: vi.fn(),
        recordFailure: vi.fn(),
      }),
    },
    adapters: { get: () => adapter as unknown as AdapterPort },
  });

  const inner = new BudgetTracker({ sessionBudget: 10, allowUnpricedModels: true });
  const released: string[] = [];
  const settled: Array<{ id: string; cost: number }> = [];
  const budget: BudgetPort = {
    estimate: (m, p, input, output) => inner.estimate(m, p, input, output),
    reserve: (id, cost) => inner.reserve(id, cost),
    settle: (id, cost, meta) => {
      settled.push({ id, cost });
      inner.settle(id, cost, meta);
    },
    release: (id) => {
      released.push(id);
      inner.release(id);
    },
    report: () => inner.report(),
  };

  const pipeline = new RequestPipeline({
    executor,
    budget,
    emit: () => {},
    now: () => 0,
    plugins: {
      fireRequest: vi.fn(async () => {}),
      fireResponse: vi.fn(async () => {}),
      fireError: vi.fn(async () => {}),
    },
    sleep: async () => {},
  });

  return { pipeline, released, settled };
}

const streamInput = (requestId: string, overrides: Record<string, unknown> = {}) => ({
  requestId,
  startTime: 0,
  provider: "test",
  model,
  messages,
  params: { model, messages },
  estimatedCost: 0.5,
  policy: {},
  fallbackCandidates: () => [],
  estimateFallbackCost: () => 0,
  getProviderTimeout: () => 0,
  ...overrides,
});

async function drain(pipeline: RequestPipeline, input: unknown): Promise<void> {
  for await (const chunk of pipeline.runStream(input as never)) {
    void chunk;
  }
}

describe("caller abort after a delivered chunk settles the estimate (N-6)", () => {
  it("settles at the estimate instead of releasing the reservation", async () => {
    const controller = new AbortController();
    const { pipeline, released, settled } = setup(async function* () {
      yield { type: "text", text: "hi" };
      controller.abort();
      throw new Error("caller aborted");
    });

    await expect(
      drain(pipeline, streamInput("req_abort", { callerSignal: controller.signal })),
    ).rejects.toThrow(/aborted/);

    expect(settled).toEqual([{ id: "req_abort", cost: 0.5 }]);
    expect(released).toEqual([]);
  });

  it("releases when the abort happens before any chunk", async () => {
    const controller = new AbortController();
    controller.abort();
    const { pipeline, released, settled } = setup(async function* () {
      throw new Error("caller aborted");
    });

    await expect(
      drain(pipeline, streamInput("req_pre_dispatch", { callerSignal: controller.signal })),
    ).rejects.toThrow(/aborted/);

    expect(settled).toEqual([]);
    expect(released).toContain("req_pre_dispatch");
  });
});
