import { CreateApiKeyRequest } from "@hilbras/protocol";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";
import { currentUser, problem } from "@/http";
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
    .where(and(eq(apiKeys.workspaceId, workspace.id), isNull(apiKeys.revokedAt)));

  return NextResponse.json({ keys: rows.map(toWireApiKey) });
}

export async function POST(request: Request) {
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
  const generated = generateApiKey();
  const [row] = await db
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

  return NextResponse.json(
    { key: toWireApiKey(row), secret: generated.secret },
    { status: 201 },
  );
}
