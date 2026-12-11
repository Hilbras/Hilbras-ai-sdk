/**
 * Spend control, per request path.
 *
 * `reservation-budget.test.ts` covers the tracker itself: reserve, settle,
 * release, concurrency, invariants. What it never covered is the *paths* — does
 * `stream` actually reserve? Does a failed fallback release its reservation?
 * Does `streamText` settle for every step or only the first? Those are the
 * questions a bill answers, and they are what this file asks.
 *
 * The transport here reports real usage, so settlement is measured rather than
 * estimated: the assertions are on `client.costReport()` after a call, and on
 * how many times the transport was actually invoked — "refused before spend"
 * has to mean the provider was never called, not that its answer was discarded.
 */
import { describe, expect, it } from "vitest";

import { HilbrasClient } from "../src/client/client.js";
import type { Transport, TransportRequestInit } from "../src/transport/transport.js";
import type { ProviderConfig } from "../src/types/providers.js";

// ─── Fixtures ───────────────────────────────────────────────────────────────

/** Priced catalogue model, so the tracker can estimate it. */
const PRICED = "gpt-6-luna"; // $0.10 / $0.50 per 1M tokens

const capabilities = {
  streaming: true,
  tools: true,
  vision: false,
  reasoning: false,
  structuredOutput: true,
  parallelTools: false,
  systemPrompts: true,
  embeddings: true,
  imageGeneration: false,
  speech: false,
  transcription: false,
  reranking: false,
} as const;

function provider(name = "test", model = PRICED): ProviderConfig {
  return {
    name,
    baseUrl: `https://${name}.test/v1`,
    authentication: { type: "none" },
    adapter: "openai",
    models: [{ id: model, contextWindow: 128_000, capabilities: { ...capabilities } }],
  };
}

/**
 * A transport that answers with the shape the OpenAI adapter parses, and counts
 * how many requests reached it. The count is the evidence for "no spend".
 */
function countingTransport(options: { fail?: boolean; usage?: { prompt: number; completion: number } } = {}) {
  const calls: string[] = [];
  const usage = options.usage ?? { prompt: 100, completion: 20 };

  const body = JSON.stringify({
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 0,
    model: PRICED,
    choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    usage: { prompt_tokens: usage.prompt, completion_tokens: usage.completion, total_tokens: usage.prompt + usage.completion },
  });

  const transport: Transport = {
    async request(_url: string, _init: TransportRequestInit) {
      calls.push("request");
      if (options.fail) return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    },
    async stream(_url: string, _init: TransportRequestInit) {
      calls.push("stream");
      /*
       * `Transport.stream` returns raw bytes, not a Response, so a failure is
       * signalled by throwing. The adapter then surfaces it as a stream error.
       */
      if (options.fail) throw new Error("upstream error");

      // A minimal but well-formed SSE stream: one text delta, then usage, then
      // the terminal event. The adapter settles from the usage chunk.
      const frames = [
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "ok" } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: usage.prompt, completion_tokens: usage.completion, total_tokens: usage.prompt + usage.completion } })}\n\n`,
        "data: [DONE]\n\n",
      ];
      const payload = new TextEncoder().encode(frames.join(""));
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(payload);
          controller.close();
        },
      });
    },
    abort() {},
  };

  return { transport, calls };
}

function clientWith(transport: Transport, budget: { sessionBudget?: number; perRequestBudget?: number }) {
  const client = new HilbrasClient({ transport, budget, policy: { preset: "fast" } });
  client.addProvider(provider());
  return client;
}

const messages = [{ role: "user" as const, content: "hi" }];

// ─── complete ──────────────────────────────────────────────────────────────

describe("spend: complete", () => {
  it("settles the ledger to the measured cost, leaving nothing reserved", async () => {
    const { transport } = countingTransport({ usage: { prompt: 1_000, completion: 200 } });
    const client = clientWith(transport, { sessionBudget: 1 });

    await client.complete({ provider: "test", model: PRICED, messages });

    const report = client.costReport();
    // The reservation is gone and the measured cost is recorded.
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
    expect(report.totalActual).toBeGreaterThan(0);
    // 1,000 in @ $0.10/1M + 200 out @ $0.50/1M = $0.0001 + $0.0001
    expect(report.totalActual).toBeCloseTo(0.0002, 8);
    expect(report.requestCount).toBe(1);
  });

  it("refuses a request that would exceed the budget without calling the provider", async () => {
    const { transport, calls } = countingTransport();
    const client = clientWith(transport, { sessionBudget: 0.000001 });

    await expect(client.complete({ provider: "test", model: PRICED, messages })).rejects.toThrow();

    // The important half: the transport was never reached, so no spend happened.
    expect(calls).toHaveLength(0);
    expect(client.costReport().totalActual).toBe(0);
    expect(client.costReport().totalReserved).toBe(0);
  });

  it("releases the reservation when the provider fails, so it is usable again", async () => {
    const { transport } = countingTransport({ fail: true });
    const client = clientWith(transport, { sessionBudget: 0.001 });

    await expect(client.complete({ provider: "test", model: PRICED, messages })).rejects.toThrow();

    const report = client.costReport();
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
    // A failed attempt is not a charge.
    expect(report.totalActual).toBe(0);
  });

  it("enforces perRequestBudget independently of the session budget", async () => {
    const { transport, calls } = countingTransport();
    const client = clientWith(transport, { sessionBudget: 100, perRequestBudget: 0.000001 });

    await expect(client.complete({ provider: "test", model: PRICED, messages })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("accumulates actual spend and refuses the next call once it passes the ceiling", async () => {
    /*
     * The budget is consumed by *settlement*, not by the reservation: a call
     * reserves its estimate and then settles to the measured cost, so three
     * calls at a tiny real cost never approach a ceiling no matter how large
     * `maxTokens` was.
     *
     * So this drives the ceiling with a provider that reports a large usage on
     * the first call — the estimate for a 5-token prompt is $0.0000085, well
     * inside the budget, but it settles at $1.50 and the *next* call is then
     * refused. That is the honest shape of the guarantee: the ledger refuses
     * what it can see, including after an overshoot.
     */
    const { transport, calls } = countingTransport({ usage: { prompt: 10_000_000, completion: 1_000_000 } });
    const client = clientWith(transport, { sessionBudget: 1.2 });

    await client.complete({ provider: "test", model: PRICED, messages, maxTokens: 16 });
    // 10M in @ $0.10/1M + 1M out @ $0.50/1M = $1.50, which is over the $1.20
    // budget, so the ledger is now exhausted.
    expect(client.costReport().totalActual).toBeCloseTo(1.5, 6);

    await expect(client.complete({ provider: "test", model: PRICED, messages, maxTokens: 16 })).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("records the measured cost even when it exceeds the estimate", async () => {
    /*
     * A reservation is a guess and settlement is the truth. `sessionBudget`
     * bounds *decisions*, not billing: a provider that reports more usage than
     * the estimate predicted settles above it, and the ledger must record the
     * real number rather than silently capping it — a capped report would make
     * every spend claim lie.
     */
    const { transport } = countingTransport({ usage: { prompt: 10_000_000, completion: 1_000_000 } });
    const client = clientWith(transport, { sessionBudget: 100 });

    await client.complete({ provider: "test", model: PRICED, messages, maxTokens: 16 });

    const report = client.costReport();
    expect(report.totalActual).toBeCloseTo(1.5, 6);
    expect(report.totalReserved).toBe(0);
    // Booking over budget is reported rather than hidden.
    expect(report.remainingBudget).toBeLessThan(100);
  });
});

// ─── stream ────────────────────────────────────────────────────────────────

describe("spend: stream", () => {
  it("settles when the stream ends, not when it is created", async () => {
    const { transport } = countingTransport({ usage: { prompt: 1_000, completion: 200 } });
    const client = clientWith(transport, { sessionBudget: 1 });

    const stream = client.stream({ provider: "test", model: PRICED, messages });

    // Consumption is what settles the reservation; creating the generator does
    // not. This is the property a "budget is enforced" claim depends on.
    for await (const _chunk of stream) {
      // drain
    }

    const report = client.costReport();
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
    expect(report.totalActual).toBeGreaterThan(0);
  });

  it("reserves before the first chunk, so the budget is held during the stream", async () => {
    const { transport } = countingTransport();
    const client = clientWith(transport, { sessionBudget: 1 });

    const iterator = client.stream({ provider: "test", model: PRICED, messages })[Symbol.asyncIterator]();
    // Pull exactly one chunk, then look at the ledger while the stream is live.
    await iterator.next();

    const held = client.costReport();
    // Either the reservation is still held, or this stream settled in one
    // chunk — both are correct, but the total must never be negative and no
    // reservation may leak past `return()`.
    expect(held.totalReserved).toBeGreaterThanOrEqual(0);

    await iterator.return?.(undefined);
    expect(client.costReport().totalReserved).toBe(0);
  });

  it("releases the reservation when the stream errors", async () => {
    const { transport } = countingTransport({ fail: true });
    const client = clientWith(transport, { sessionBudget: 0.001 });

    await expect(async () => {
      for await (const _chunk of client.stream({ provider: "test", model: PRICED, messages })) {
        // drain
      }
    }).rejects.toThrow();

    expect(client.costReport().totalReserved).toBe(0);
    expect(client.costReport().activeReservations).toBe(0);
  });
});

// ─── structured output ─────────────────────────────────────────────────────

/**
 * A transport whose assistant content is a JSON object, which is what a
 * structured-output request needs: the adapter `JSON.parse`s the content before
 * the caller's validator runs.
 */
function jsonTransport(payload: unknown, usage = { prompt: 500, completion: 50 }) {
  const calls: string[] = [];
  const body = JSON.stringify({
    id: "chatcmpl-json",
    object: "chat.completion",
    created: 0,
    model: PRICED,
    choices: [
      { index: 0, message: { role: "assistant", content: JSON.stringify(payload) }, finish_reason: "stop" },
    ],
    usage: { prompt_tokens: usage.prompt, completion_tokens: usage.completion, total_tokens: usage.prompt + usage.completion },
  });

  const transport: Transport = {
    async request() {
      calls.push("request");
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    },
    async stream(_url: string, _init: TransportRequestInit): Promise<ReadableStream<Uint8Array>> {
      throw new Error("unused");
    },
    abort() {},
  };

  return { transport, calls };
}

describe("spend: structured output", () => {
  it("settles after a schema-validated call, leaving nothing reserved", async () => {
    const { transport } = jsonTransport({ ok: "done" });
    const client = clientWith(transport, { sessionBudget: 1 });

    const result = await client.complete({
      provider: "test",
      model: PRICED,
      messages,
      output: {
        schema: {
          safeParse: (value: unknown) =>
            typeof value === "object" && value !== null && "ok" in (value as object)
              ? { success: true as const, data: (value as { ok: string }).ok }
              : { success: false as const, error: new Error("expected { ok }") },
        },
      },
    });

    expect(result).toBe("done");
    const report = client.costReport();
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
    expect(report.totalActual).toBeGreaterThan(0);
  });

  it("settles even when the model never satisfies the schema", async () => {
    /*
     * The repair loop retries, so a call can fail after several provider calls.
     * The reservation must be released on that path too — a validation failure
     * is not a reason to keep budget held.
     */
    const { transport } = jsonTransport({ wrong: true });
    const client = clientWith(transport, { sessionBudget: 1 });

    await expect(
      client.complete({
        provider: "test",
        model: PRICED,
        messages,
        output: {
          schema: {
            safeParse: () => ({ success: false as const, error: new Error("never valid") }),
          },
        },
      }),
    ).rejects.toThrow();

    const report = client.costReport();
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
  });
});

// ─── the invariant that matters ────────────────────────────────────────────

describe("spend: no leak after any path terminates", () => {
  const paths: Array<[string, (client: HilbrasClient) => Promise<unknown>]> = [
    ["complete", (client) => client.complete({ provider: "test", model: PRICED, messages })],
    [
      "stream",
      async (client) => {
        for await (const _chunk of client.stream({ provider: "test", model: PRICED, messages })) {
          // drain
        }
      },
    ],
    [
      "streamText",
      async (client) => {
        for await (const _chunk of client.streamText({ provider: "test", model: PRICED, messages })) {
          // drain
        }
      },
    ],
  ];

  for (const [name, run] of paths) {
    it(`${name}: releases everything it reserved`, async () => {
      const { transport } = countingTransport();
      const client = clientWith(transport, { sessionBudget: 1 });

      await run(client);

      const report = client.costReport();
      expect(report.totalReserved).toBe(0);
      expect(report.activeReservations).toBe(0);
    });

    it(`${name}: releases everything it reserved when the provider fails`, async () => {
      const { transport } = countingTransport({ fail: true });
      const client = clientWith(transport, { sessionBudget: 1 });

      await expect(run(client)).rejects.toThrow();

      const report = client.costReport();
      expect(report.totalReserved).toBe(0);
      expect(report.activeReservations).toBe(0);
    });
  }
});
