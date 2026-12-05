import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { budgets } from "../db/schema";

export function currentPeriod(now = new Date()): string {
  return `monthly:${now.toISOString().slice(0, 7)}`;
}

export async function getBudget(workspaceId: string, period = currentPeriod()) {
  const [row] = await db
    .select()
    .from(budgets)
    .where(and(eq(budgets.workspaceId, workspaceId), eq(budgets.period, period)))
    .limit(1);
  return row ?? null;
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
