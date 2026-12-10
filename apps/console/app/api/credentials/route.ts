import { CreateProviderCredentialRequest } from "@hilbras/protocol";
import { NextResponse } from "next/server";
import { listCredentials, saveCredential } from "@/credentials/service";
import { toWireCredential } from "@/credentials/wire";
import { crossOriginRejection, currentUser, problem } from "@/http";
import { workspaceFor } from "@/workspaces";

export async function GET(request: Request) {
  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const workspace = await workspaceFor(user);
  const rows = await listCredentials(workspace.id);
  return NextResponse.json({ credentials: rows.map(toWireCredential) });
}

export async function POST(request: Request) {
  const crossOrigin = crossOriginRejection(request);
  if (crossOrigin) return crossOrigin;

  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const parsed = CreateProviderCredentialRequest.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return problem(
      400,
      "invalid-request",
      parsed.error.issues.map((issue) => issue.message).join("; "),
    );
  }

  const workspace = await workspaceFor(user);
  const row = await saveCredential(
    workspace.id,
    parsed.data.provider,
    parsed.data.secret,
  );

  return NextResponse.json({ credential: toWireCredential(row) }, { status: 201 });
}
