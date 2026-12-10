import { SetBudgetRequest } from "@hilbras/protocol";
import { NextResponse } from "next/server";
import { ensureBudget, setBudget } from "@/budgets/service";
import { toWireBudget } from "@/budgets/wire";
import { crossOriginRejection, currentUser, problem } from "@/http";
import { workspaceFor } from "@/workspaces";

export async function GET(request: Request) {
  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const workspace = await workspaceFor(user);
  const budget = await ensureBudget(workspace.id);
  return NextResponse.json({ budget: budget ? toWireBudget(budget) : null });
}

export async function POST(request: Request) {
  const crossOrigin = crossOriginRejection(request);
  if (crossOrigin) return crossOrigin;

  const user = await currentUser(request);
  if (!user) return problem(401, "unauthorized", "Authentication required");

  const parsed = SetBudgetRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return problem(400, "invalid-request", parsed.error.issues.map((issue) => issue.message).join("; "));
  }

  const workspace = await workspaceFor(user);
  const budget = await setBudget(workspace.id, parsed.data.limitUsd);
  return NextResponse.json({ budget: toWireBudget(budget) });
}
