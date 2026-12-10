import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { db } from "../db";
import { apiKeys } from "../db/schema";

export interface GeneratedApiKey {
  secret: string;
  prefix: string;
  hash: string;
}

export function generateApiKey(environment: "live" | "test" = "live"): GeneratedApiKey {
  const id = randomBytes(3).toString("hex");
  const body = randomBytes(32).toString("base64url");
  const secret = `hb_${environment}_${id}_${body}`;
  return {
    secret,
    prefix: `hb_${environment}_${id}`,
    hash: hashApiKey(secret),
  };
}

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export async function listApiKeys(workspaceId: string) {
  return db
    .select()
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.workspaceId, workspaceId),
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
      ),
    )
    .orderBy(desc(apiKeys.createdAt));
}
