import type { UsageEvent } from "@hilbras/protocol";
import type { usageEvents } from "../db/schema";

type UsageRow = typeof usageEvents.$inferSelect;

export function toWireUsage(row: UsageRow): UsageEvent {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    apiKeyId: row.apiKeyId ?? undefined,
    requestId: row.requestId,
    provider: row.provider,
    model: row.model,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    costUsd: Number(row.costUsd),
    latencyMs: row.latencyMs,
    status: row.status as UsageEvent["status"],
    createdAt: row.createdAt.toISOString(),
  };
}
