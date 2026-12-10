/**
 * @hilbras/sdk — tests/cost/budget-estimate.test.ts
 *
 * Regression tests for F-07: pre-flight cost estimates must include an
 * output-token allowance, otherwise output-heavy models are systematically
 * under-reserved and a session budget caps only a fraction of real spend.
 */

import { describe, expect, it } from "vitest";
import { BudgetTracker } from "../../src/cost/tracker.js";
import { estimateCost } from "../../src/tokens/counter.js";
import { budgetFromConfig } from "../../src/config/resolved-config.js";
import { DEFAULT_CONFIG } from "../../src/config/config-schema.js";

describe("BudgetTracker output-token allowance (F-07)", () => {
  it("defaults to a 256-token output allowance when omitted", () => {
    const tracker = new BudgetTracker({ sessionBudget: 10 });
    const expected = estimateCost(1000, 256, "OpenAI", "gpt-5.6-sol").totalCost;
    expect(tracker.estimate("gpt-5.6-sol", "OpenAI", 1000)).toBeCloseTo(expected, 12);
    // Input-only would be materially smaller.
    expect(tracker.estimate("gpt-5.6-sol", "OpenAI", 1000)).toBeGreaterThan(
      estimateCost(1000, 0, "OpenAI", "gpt-5.6-sol").totalCost,
    );
  });

  it("honours an explicit allowance and an explicit zero for callers that need it", () => {
    const tracker = new BudgetTracker({ sessionBudget: 10, estimatedOutputTokens: 1024 });
    expect(tracker.estimate("gpt-5.6-sol", "OpenAI", 1000)).toBeCloseTo(
      estimateCost(1000, 1024, "OpenAI", "gpt-5.6-sol").totalCost,
      12,
    );
    expect(tracker.estimate("gpt-5.6-sol", "OpenAI", 1000, 0)).toBeCloseTo(
      estimateCost(1000, 0, "OpenAI", "gpt-5.6-sol").totalCost,
      12,
    );
  });

  it("propagates the allowance through budgetFromConfig", () => {
    const budget = budgetFromConfig({ ...DEFAULT_CONFIG, estimatedOutputTokens: 512 });
    expect(budget.estimatedOutputTokens).toBe(512);
    const tracker = new BudgetTracker(budget);
    expect(tracker.estimate("gpt-5.6-sol", "OpenAI", 1000)).toBeCloseTo(
      estimateCost(1000, 512, "OpenAI", "gpt-5.6-sol").totalCost,
      12,
    );
  });
});
