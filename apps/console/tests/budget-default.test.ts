import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultMonthlyBudgetUsd } from "../src/budgets/service";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("defaultMonthlyBudgetUsd", () => {
  it("is disabled when the variable is unset or empty", () => {
    vi.stubEnv("HILBRAS_DEFAULT_MONTHLY_BUDGET_USD", "");
    expect(defaultMonthlyBudgetUsd()).toBeNull();
    vi.stubEnv("HILBRAS_DEFAULT_MONTHLY_BUDGET_USD", "   ");
    expect(defaultMonthlyBudgetUsd()).toBeNull();
  });

  it("parses a positive plan default", () => {
    vi.stubEnv("HILBRAS_DEFAULT_MONTHLY_BUDGET_USD", "25.5");
    expect(defaultMonthlyBudgetUsd()).toBe(25.5);
  });

  it("treats zero as a blocking limit", () => {
    vi.stubEnv("HILBRAS_DEFAULT_MONTHLY_BUDGET_USD", "0");
    expect(defaultMonthlyBudgetUsd()).toBe(0);
  });

  it("rejects malformed values instead of disabling the cap", () => {
    for (const value of ["abc", "-1", "Infinity", "1e308"]) {
      vi.stubEnv("HILBRAS_DEFAULT_MONTHLY_BUDGET_USD", value);
      expect(() => defaultMonthlyBudgetUsd()).toThrow(/HILBRAS_DEFAULT_MONTHLY_BUDGET_USD/);
    }
  });
});
