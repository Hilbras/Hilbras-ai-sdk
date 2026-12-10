/**
 * @hilbras/sdk — tests/cost/budget-unary-usage.test.ts
 *
 * End-to-end regression for F-07: unary complete() must settle the budget
 * against provider-reported token usage (including output tokens), not just
 * the input-only pre-flight estimate.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { HilbrasClient } from "../../src/client/client.js";
import { estimateCost } from "../../src/tokens/counter.js";

const IN = 900;
const OUT = 900;

describe("unary complete() settles budget against actual usage (F-07)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("counts output tokens in the recorded cost", async () => {
    const body = {
      id: "chatcmpl-usage",
      object: "chat.completion",
      created: 0,
      model: "gpt-5.6-sol",
      choices: [
        { index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: IN, completion_tokens: OUT, total_tokens: IN + OUT },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    const client = new HilbrasClient({ budget: { sessionBudget: 100 } });
    client.addProviderFromCatalog("openai", "gpt-5.6-sol", "sk-test-key");

    const N = 5;
    for (let i = 0; i < N; i++) {
      await client.complete({
        provider: "OpenAI",
        model: "gpt-5.6-sol",
        messages: [{ role: "user", content: "x".repeat(IN * 4) }],
      });
    }

    const report = client.costReport();
    const expectedPerCall = estimateCost(IN, OUT, "OpenAI", "gpt-5.6-sol").totalCost;
    expect(report.totalActual / N).toBeCloseTo(expectedPerCall, 8);
    // Input-only would be ~5x smaller for gpt-5.6-sol; assert we are not there.
    expect(report.totalActual / N).toBeGreaterThan(
      estimateCost(IN, 0, "OpenAI", "gpt-5.6-sol").totalCost * 2,
    );
  });
});
