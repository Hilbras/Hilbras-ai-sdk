import { NextResponse } from "next/server";
import { auth } from "./auth";

export function problem(status: number, code: string, detail: string) {
  return NextResponse.json(
    {
      type: `https://hilbras.dev/errors/${code}`,
      title: code,
      status,
      detail,
    },
    {
      status,
      headers: { "content-type": "application/problem+json" },
    },
  );
}

export async function currentUser(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session?.user ?? null;
}
