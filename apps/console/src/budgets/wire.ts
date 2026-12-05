import type { Budget } from "@hilbras/protocol";
import type { budgets } from "../db/schema";

type BudgetRow = typeof budgets.$inferSelect;

export function toWireBudget(row: BudgetRow): Budget {
  return {
    workspaceId: row.workspaceId,
    period: row.period.startsWith("daily") ? "daily" : "monthly",
    limitUsd: Number(row.limitUsd),
    reservedUsd: Number(row.reservedUsd),
    spentUsd: Number(row.spentUsd),
    updatedAt: row.updatedAt.toISOString(),
  };
}
