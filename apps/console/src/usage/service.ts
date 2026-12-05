import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { usageEvents } from "../db/schema";

export interface UsageInput {
  workspaceId: string;
  apiKeyId?: string | null;
  requestId: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  status: "success" | "error" | "aborted";
  costUsd?: number;
}

export async function recordUsage(input: UsageInput): Promise<void> {
  await db.insert(usageEvents).values({
    workspaceId: input.workspaceId,
    apiKeyId: input.apiKeyId ?? null,
    requestId: input.requestId,
    provider: input.provider,
    model: input.model,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    costUsd: (input.costUsd ?? 0).toFixed(6),
    latencyMs: input.latencyMs,
    status: input.status,
  });
}

export async function listUsage(workspaceId: string, limit = 50) {
  return db
    .select()
    .from(usageEvents)
    .where(eq(usageEvents.workspaceId, workspaceId))
    .orderBy(desc(usageEvents.createdAt))
    .limit(limit);
}
