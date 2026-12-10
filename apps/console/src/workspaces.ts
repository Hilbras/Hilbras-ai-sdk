import { eq } from "drizzle-orm";
import { db } from "./db";
import { workspaces } from "./db/schema";

export async function workspaceFor(user: { id: string; name?: string | null }) {
  const existing = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.ownerId, user.id))
    .limit(1);

  if (existing[0]) return existing[0];

  const slug = `u-${user.id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16)}`;
  const [created] = await db
    .insert(workspaces)
    .values({
      ownerId: user.id,
      name: user.name?.trim() || "Personal",
      slug,
    })
    .returning();

  return created;
}
