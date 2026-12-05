import { desc, eq } from "drizzle-orm";
import { generateDek, sealSecret, wrapDek } from "../crypto/envelope";
import { db } from "../db";
import { providerCredentials } from "../db/schema";

export async function saveCredential(
  workspaceId: string,
  provider: string,
  secret: string,
) {
  const dek = generateDek();
  const wrappedDek = wrapDek(dek, workspaceId);
  const ciphertext = sealSecret(secret, dek);

  const [row] = await db
    .insert(providerCredentials)
    .values({ workspaceId, provider, wrappedDek, ciphertext })
    .onConflictDoUpdate({
      target: [providerCredentials.workspaceId, providerCredentials.provider],
      set: { wrappedDek, ciphertext, keyVersion: 1, rotatedAt: new Date() },
    })
    .returning();

  return row;
}

export async function listCredentials(workspaceId: string) {
  return db
    .select({
      workspaceId: providerCredentials.workspaceId,
      provider: providerCredentials.provider,
      keyVersion: providerCredentials.keyVersion,
      createdAt: providerCredentials.createdAt,
      rotatedAt: providerCredentials.rotatedAt,
    })
    .from(providerCredentials)
    .where(eq(providerCredentials.workspaceId, workspaceId))
    .orderBy(desc(providerCredentials.createdAt));
}
