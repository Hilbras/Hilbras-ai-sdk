import { CreateApiKeyRequest } from "@hilbras/protocol";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { apiKeys, type ApiKeyRow } from "@/db/schema";
import { crossOriginRejection, currentUser, problem } from "@/http";
import { generateApiKey } from "@/keys/service";
import { toWireApiKey } from "@/keys/wire";
import { workspaceFor } from "@/workspaces";

export async function GET(request: Request) {
  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const workspace = await workspaceFor(user);
  const rows = await db
    .select()
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.workspaceId, workspace.id),
        isNull(apiKeys.revokedAt),
        // An expired key no longer authenticates; do not list it as active.
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
      ),
    );

  return NextResponse.json({ keys: rows.map(toWireApiKey) });
}

export async function POST(request: Request) {
  const crossOrigin = crossOriginRejection(request);
  if (crossOrigin) return crossOrigin;

  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const body = await request.json().catch(() => null);
  const parsed = CreateApiKeyRequest.safeParse(body);
  if (!parsed.success) {
    return problem(
      400,
      "invalid-request",
      parsed.error.issues.map((issue) => issue.message).join("; "),
    );
  }

  const workspace = await workspaceFor(user);
  // The lookup prefix is a 24-bit namespace under a global unique index.
  // Retry a birthday collision instead of surfacing a sporadic 500.
  let row: ApiKeyRow | undefined;
  let secret = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const generated = generateApiKey();
    try {
      [row] = await db
        .insert(apiKeys)
        .values({
          workspaceId: workspace.id,
          name: parsed.data.name,
          prefix: generated.prefix,
          hash: generated.hash,
          scopes: parsed.data.scopes,
          expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
        })
        .returning();
      secret = generated.secret;
      break;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "23505" || attempt === 4) throw error;
    }
  }
  if (!row) {
    return problem(500, "key-generation-failed", "Could not allocate a unique API key");
  }

  return NextResponse.json(
    { key: toWireApiKey(row), secret },
    { status: 201 },
  );
}
