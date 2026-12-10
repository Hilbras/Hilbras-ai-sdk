import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { budgets } from "../db/schema";

export function currentPeriod(now = new Date()): string {
  return `monthly:${now.toISOString().slice(0, 7)}`;
}

/** Largest value the numeric(12,6) column can represent. */
const MAX_LIMIT_USD = 999_999;

/**
 * Default monthly limit applied to a workspace that has no budget row.
 *
 * Unset or empty disables the default and preserves the historical unlimited
 * behavior. A present but malformed value throws instead of silently disabling
 * the cap, because a typo in an operator setting must not remove spend control.
 */
export function defaultMonthlyBudgetUsd(): number | null {
  const raw = process.env.HILBRAS_DEFAULT_MONTHLY_BUDGET_USD?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > MAX_LIMIT_USD) {
    throw new Error(
      `HILBRAS_DEFAULT_MONTHLY_BUDGET_USD must be a number between 0 and ${MAX_LIMIT_USD}`,
    );
  }
  return value;
}

export async function getBudget(workspaceId: string, period = currentPeriod()) {
  const [row] = await db
    .select()
    .from(budgets)
    .where(and(eq(budgets.workspaceId, workspaceId), eq(budgets.period, period)))
    .limit(1);
  return row ?? null;
}

/**
 * Read the budget, creating the configured plan default when no row exists.
 *
 * A workspace without a row previously had no spend cap at all; with
 * `HILBRAS_DEFAULT_MONTHLY_BUDGET_USD` set, the first request (or dashboard
 * load) materializes that limit. Concurrent inserts are harmless because the
 * row is unique per workspace and period.
 */
export async function ensureBudget(workspaceId: string, period = currentPeriod()) {
  const existing = await getBudget(workspaceId, period);
  if (existing) return existing;

  const limitUsd = defaultMonthlyBudgetUsd();
  if (limitUsd === null) return null;

  await db
    .insert(budgets)
    .values({ workspaceId, period, limitUsd: limitUsd.toFixed(6) })
    .onConflictDoNothing();
  return getBudget(workspaceId, period);
}

export async function setBudget(
  workspaceId: string,
  limitUsd: number,
  period = currentPeriod(),
) {
  const [row] = await db
    .insert(budgets)
    .values({ workspaceId, period, limitUsd: limitUsd.toFixed(6) })
    .onConflictDoUpdate({
      target: [budgets.workspaceId, budgets.period],
      set: { limitUsd: limitUsd.toFixed(6), updatedAt: new Date() },
    })
    .returning();
  return row;
}

export async function reserve(
  workspaceId: string,
  estimateUsd: number,
  period = currentPeriod(),
): Promise<boolean> {
  const rows = await db
    .update(budgets)
    .set({
      reservedUsd: sql`${budgets.reservedUsd} + ${estimateUsd}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(budgets.workspaceId, workspaceId),
        eq(budgets.period, period),
        sql`${budgets.spentUsd} + ${budgets.reservedUsd} + ${estimateUsd} <= ${budgets.limitUsd}`,
      ),
    )
    .returning({ id: budgets.id });
  return rows.length > 0;
}

export async function settle(
  workspaceId: string,
  estimateUsd: number,
  actualUsd: number,
  period = currentPeriod(),
): Promise<void> {
  await db
    .update(budgets)
    .set({
      reservedUsd: sql`GREATEST(${budgets.reservedUsd} - ${estimateUsd}, 0)`,
      spentUsd: sql`${budgets.spentUsd} + ${actualUsd}`,
      updatedAt: new Date(),
    })
    .where(and(eq(budgets.workspaceId, workspaceId), eq(budgets.period, period)));
}

export async function release(
  workspaceId: string,
  estimateUsd: number,
  period = currentPeriod(),
): Promise<void> {
  await db
    .update(budgets)
    .set({
      reservedUsd: sql`GREATEST(${budgets.reservedUsd} - ${estimateUsd}, 0)`,
      updatedAt: new Date(),
    })
    .where(and(eq(budgets.workspaceId, workspaceId), eq(budgets.period, period)));
}
