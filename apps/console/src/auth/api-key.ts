import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { apiKeys } from "../db/schema";

export interface AuthenticatedKey {
  keyId: string;
  workspaceId: string;
  scopes: string[];
}

export function parseApiKey(secret: string): string | null {
  const match = /^(hb_(?:live|test)_[a-z0-9]{6})_[A-Za-z0-9_-]{32,}$/.exec(secret);
  return match?.[1] ?? null;
}

export function matchesHash(secret: string, hash: string): boolean {
  const expected = Buffer.from(hash, "hex");
  const actual = createHash("sha256").update(secret).digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function authenticateApiKey(
  authorization: string | null,
): Promise<AuthenticatedKey | null> {
  if (!authorization?.startsWith("Bearer ")) return null;

  const secret = authorization.slice("Bearer ".length).trim();
  const prefix = parseApiKey(secret);
  if (!prefix) return null;

  const [row] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.prefix, prefix), isNull(apiKeys.revokedAt)))
    .limit(1);

  if (!row) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
  if (!matchesHash(secret, row.hash)) return null;

  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id));

  return {
    keyId: row.id,
    workspaceId: row.workspaceId,
    scopes: row.scopes,
  };
}

export function hasScope(key: AuthenticatedKey, scope: string): boolean {
  return key.scopes.includes(scope) || key.scopes.includes("admin");
}
