/**
 * Multi-modal paths and the budget.
 *
 * These five operations — `embed`, `rerank`, `generateImage`, `generateSpeech`,
 * `transcribe` — went through `_runMultiModal`, which had retries and a circuit
 * breaker but **never touched the budget**. Measured: an `embed` under a
 * `sessionBudget` reported `requestCount: 0` and `totalActual: 0`, so a budget
 * could not see, price, or refuse any non-chat call. The docs claimed otherwise
 * in two places.
 *
 * Every case here would have passed trivially before the fix by asserting the
 * wrong thing (a call that "succeeds" while charging nothing), so each one
 * asserts the ledger, not just the return value.
 */
import { describe, expect, it } from "vitest";

import { HilbrasClient } from "../src/client/client.js";
import type { Transport } from "../src/transport/transport.js";
import type { ProviderConfig } from "../src/types/providers.js";

/**
 * A priced chat-capable provider whose model ids match the embedding and
 * image rows in the pricing table, so the tracker can estimate them.
 */
function providerWith(modelId: string): ProviderConfig {
  return {
    name: "mm",
    baseUrl: "https://mm.test/v1",
    authentication: { type: "none" },
    adapter: "openai",
    models: [{ id: modelId, contextWindow: 8192, capabilities: {} as never }],
  };
}

/** Answers every multi-modal shape the OpenAI adapter can request. */
function transportFor(kind: "embed" | "rerank" | "image" | "speech" | "transcribe") {
  const calls: string[] = [];

  const transport: Transport = {
    async request(url: string) {
      calls.push(url);
      switch (kind) {
        case "embed":
          return new Response(
            JSON.stringify({ data: [{ embedding: [0.1, 0.2] }], usage: { prompt_tokens: 1_000, total_tokens: 1_000 } }),
            { status: 200 },
          );
        case "image":
          return new Response(JSON.stringify({ data: [{ url: "https://img.test/a.png" }] }), { status: 200 });
        default:
          return new Response("{}", { status: 200 });
      }
    },
    async stream() {
      throw new Error("unused");
    },
    abort() {},
  };

  return { transport, calls };
}

function client(transport: Transport, budget: { sessionBudget?: number; perRequestBudget?: number }) {
  return new HilbrasClient({ transport, budget, policy: { preset: "fast" } });
}

describe("multi-modal: the ledger sees the call", () => {
  it("embed reserves, settles at measured usage, and leaves nothing held", async () => {
    const { transport } = transportFor("embed");
    const c = client(transport, { sessionBudget: 10 });
    c.addProvider(providerWith("text-embedding-3-small"));

    await c.embed({ provider: "mm", model: "text-embedding-3-small", input: "hello world" });

    const report = c.costReport();
    // Before the fix these were 0 / 0 / 0.
    expect(report.requestCount).toBe(1);
    expect(report.totalActual).toBeGreaterThan(0);
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
  });

  it("settles at the provider's reported tokens, not the prompt estimate", async () => {
    // The fixture reports 1,000 prompt tokens for a 2-word input. Settlement has
    // to follow the report, or every embedding is billed at a fraction of cost.
    const { transport } = transportFor("embed");
    const c = client(transport, { sessionBudget: 10 });
    c.addProvider(providerWith("text-embedding-3-small"));

    await c.embed({ provider: "mm", model: "text-embedding-3-small", input: "hi" });

    // text-embedding-3-small is $0.02/1M input, so 1,000 tokens ≈ $0.00002.
    expect(c.costReport().totalActual).toBeCloseTo(0.00002, 8);
  });

  it("refuses an over-budget embed without calling the transport", async () => {
    /*
     * A budget small enough to be under the *estimate*, not the settlement.
     * A 2-token embed estimates at $4e-8, so a $1e-7 budget legitimately allows
     * it — my first version of this test asserted a refusal that should not
     * happen. `perRequestBudget` is the field that bounds an individual call,
     * so that is what this exercises.
     */
    const { transport, calls } = transportFor("embed");
    const c = client(transport, { sessionBudget: 10, perRequestBudget: 0.00000001 });
    c.addProvider(providerWith("text-embedding-3-small"));

    await expect(c.embed({ provider: "mm", model: "text-embedding-3-small", input: "hello" })).rejects.toThrow();

    // The point of fail-closed: no request left the process.
    expect(calls).toHaveLength(0);
    expect(c.costReport().requestCount).toBe(0);
  });

  it("releases the reservation when the provider fails", async () => {
    const failing: Transport = {
      async request() {
        return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
      },
      async stream() {
        throw new Error("unused");
      },
      abort() {},
    };
    const c = client(failing, { sessionBudget: 1 });
    c.addProvider(providerWith("text-embedding-3-small"));

    await expect(c.embed({ provider: "mm", model: "text-embedding-3-small", input: "hi" })).rejects.toThrow();

    const report = c.costReport();
    expect(report.totalReserved).toBe(0);
    expect(report.activeReservations).toBe(0);
    expect(report.totalActual).toBe(0);
  });

  it("refuses an unpriced model when a budget is configured", async () => {
    /*
     * The chat pipeline already failed closed on an unpriced model; the
     * multi-modal path did not, so `allowUnpricedModels: false` was effectively
     * true for every non-chat call. A made-up model id is unpriced by
     * definition.
     */
    const { transport, calls } = transportFor("embed");
    const c = client(transport, { sessionBudget: 1 });
    c.addProvider(providerWith("no-such-embedding-model"));

    await expect(c.embed({ provider: "mm", model: "no-such-embedding-model", input: "hi" })).rejects.toThrow(
      /price|priced/i,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("multi-modal: per-unit models reserve their unit cost", () => {
  it("an image call reserves the per-image price, not zero", async () => {
    /*
     * `dall-e-3` has no token price — it is $0.04 per image. Before per-unit
     * pricing it was either absent (refused as unpriced) or $0 (free). With the
     * extended shape, `generateImage` reserves 3 × $0.04 = $0.12.
     */
    const { transport } = transportFor("image");
    const c = client(transport, { sessionBudget: 1 });
    c.addProvider(providerWith("dall-e-3"));

    await c.generateImage({ provider: "mm", model: "dall-e-3", prompt: "a hexagon", n: 3 });

    const report = c.costReport();
    expect(report.requestCount).toBe(1);
    expect(report.totalActual).toBeCloseTo(0.12, 6);
    expect(report.totalReserved).toBe(0);
  });

  it("refuses an image call whose per-image cost exceeds the budget", async () => {
    const { transport, calls } = transportFor("image");
    // One image is $0.04, so a $0.01 per-request ceiling refuses it.
    const c = client(transport, { sessionBudget: 10, perRequestBudget: 0.01 });
    c.addProvider(providerWith("dall-e-3"));

    await expect(c.generateImage({ provider: "mm", model: "dall-e-3", prompt: "x", n: 1 })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
