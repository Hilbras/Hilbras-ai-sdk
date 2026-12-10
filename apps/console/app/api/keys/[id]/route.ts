import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { apiKeys } from "@/db/schema";
import { crossOriginRejection, currentUser, problem } from "@/http";
import { toWireApiKey } from "@/keys/wire";
import { workspaceFor } from "@/workspaces";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const crossOrigin = crossOriginRejection(request);
  if (crossOrigin) return crossOrigin;

  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const { id } = await params;
  if (!UUID.test(id)) return problem(400, "invalid-request", "Invalid API key id");

  const workspace = await workspaceFor(user);
  const [row] = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiKeys.id, id),
        eq(apiKeys.workspaceId, workspace.id),
        isNull(apiKeys.revokedAt),
      ),
    )
    .returning();

  if (!row) return problem(404, "not-found", "API key not found");

  return NextResponse.json({ key: toWireApiKey(row) });
}
