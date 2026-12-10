import { describe, expect, it } from "vitest";
import {
  MAX_PROMPT_TOKENS,
  estimateCostUsd,
  estimateMaxCostUsd,
  estimatePromptTokens,
  estimateReserveUsd,
  hasPrice,
  maxOutputTokensFor,
  settlementCostUsd,
} from "../src/usage/pricing";

describe("pricing", () => {
  it("computes input and output cost", () => {
    expect(estimateCostUsd("gpt-4.1-mini", 1_000_000, 0)).toBeCloseTo(0.4);
    expect(estimateCostUsd("gpt-4.1-mini", 0, 1_000_000)).toBeCloseTo(1.6);
    expect(estimateCostUsd("gpt-4.1", 500_000, 500_000)).toBeCloseTo(5);
  });

  it("falls back to the mini price for unknown models", () => {
    expect(estimateCostUsd("unknown", 1_000_000, 0)).toBeCloseTo(0.4);
  });

  it("estimates the maximum cost of a response", () => {
    expect(estimateMaxCostUsd("gpt-4.1-mini", 1000)).toBeCloseTo(0.0016);
  });

  it("bounds prompt tokens by serialized bytes and includes tool definitions", () => {
    const messages = [{ role: "user", content: "x".repeat(1000) }];
    const withoutTools = estimatePromptTokens(messages);
    const withTools = estimatePromptTokens(messages, [
      { type: "function", function: { name: "lookup", parameters: { type: "object" } } },
    ]);

    expect(withoutTools).toBeGreaterThan(1000);
    expect(withTools).toBeGreaterThan(withoutTools);
  });

  it("reserves prompt cost as well as maximum output cost", () => {
    // 127k prompt tokens at gpt-4.1 input rate + 1 output token.
    expect(estimateReserveUsd("gpt-4.1", 127_000, 1)).toBeCloseTo(0.254008);
    expect(estimateReserveUsd("gpt-4.1-mini", 1000, 0)).toBeCloseTo(0.0004);
  });

  it("never reserves less than the settlement cost for the same usage", () => {
    for (const model of ["gpt-4.1", "gpt-4.1-mini"]) {
      const promptTokens = 127_000;
      const outputTokens = 1;
      expect(estimateReserveUsd(model, promptTokens, outputTokens)).toBeGreaterThanOrEqual(
        estimateCostUsd(model, promptTokens, outputTokens) - 1e-12,
      );
    }
  });

  it("prices the model maximum output when max_tokens is omitted", () => {
    expect(maxOutputTokensFor("gpt-4.1")).toBe(32_768);
    expect(maxOutputTokensFor("gpt-4.1-mini")).toBe(32_768);
    expect(maxOutputTokensFor("unlisted-model")).toBe(32_768);
  });

  it("regression: a prompt-heavy request reserves far more than output-only pricing", () => {
    // The pre-fix reservation for max_tokens=1 was $0.000008; the prompt cost
    // for 127k tokens is ~$0.254, a >30,000x under-reservation.
    const outputOnly = estimateMaxCostUsd("gpt-4.1", 1);
    const worstCase = estimateReserveUsd("gpt-4.1", 127_000, 1);

    expect(outputOnly).toBeCloseTo(0.000008);
    expect(worstCase).toBeGreaterThan(outputOnly * 1000);
  });

  it("exposes a bounded accepted prompt size", () => {
    expect(MAX_PROMPT_TOKENS).toBe(128_000);
  });

  it("fails closed for models without an explicit price", () => {
    expect(hasPrice("gpt-4.1")).toBe(true);
    expect(hasPrice("gpt-4.1-mini")).toBe(true);
    expect(hasPrice("unknown-model")).toBe(false);
  });

  it("settles provider usage, the estimate for content without usage, and zero for no work", () => {
    const estimate = 0.5;
    expect(
      settlementCostUsd("gpt-4.1", estimate, { inputTokens: 1000, outputTokens: 100 }, true),
    ).toBeCloseTo(estimateCostUsd("gpt-4.1", 1000, 100));
    expect(settlementCostUsd("gpt-4.1", estimate, undefined, true)).toBe(estimate);
    expect(settlementCostUsd("gpt-4.1", estimate, undefined, false)).toBe(0);
  });
});
