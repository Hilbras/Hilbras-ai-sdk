import type { ProviderCredential } from "@hilbras/protocol";

export function toWireCredential(row: {
  workspaceId: string;
  provider: string;
  keyVersion: number;
  createdAt: Date;
  rotatedAt: Date | null;
}): ProviderCredential {
  return {
    workspaceId: row.workspaceId,
    provider: row.provider,
    keyVersion: row.keyVersion,
    createdAt: row.createdAt.toISOString(),
    rotatedAt: row.rotatedAt?.toISOString(),
  };
}
