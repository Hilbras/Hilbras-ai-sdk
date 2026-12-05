import { describe, expect, it } from "vitest";
import { estimateCostUsd, estimateMaxCostUsd } from "../src/usage/pricing";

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
});
