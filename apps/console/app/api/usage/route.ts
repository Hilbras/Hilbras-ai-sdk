import { NextResponse } from "next/server";
import { currentUser, problem } from "@/http";
import { listUsage } from "@/usage/service";
import { toWireUsage } from "@/usage/wire";
import { workspaceFor } from "@/workspaces";

export async function GET(request: Request) {
  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const workspace = await workspaceFor(user);
  const rows = await listUsage(workspace.id);
  return NextResponse.json({ events: rows.map(toWireUsage) });
}
