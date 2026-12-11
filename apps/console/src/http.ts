import { NextResponse } from "next/server";
import { auth } from "./auth";

export function problem(
  status: number,
  code: string,
  detail: string,
  headers: Record<string, string> = {},
) {
  return NextResponse.json(
    {
      type: `https://sdk.hilbras.com/errors/${code}`,
      title: code,
      status,
      detail,
    },
    {
      status,
      headers: { "content-type": "application/problem+json", ...headers },
    },
  );
}

export async function currentUser(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session?.user ?? null;
}

/**
 * Reject a cookie-authenticated mutation whose Origin names another site.
 *
 * SameSite=Lax already blocks the ordinary cross-site form/fetch path, but it
 * is scoped to the registrable domain: a future or compromised sibling origin
 * under the same domain would be same-site. Require the Origin header, when
 * present, to match the request's own origin (audit hardening).
 */
export function crossOriginRejection(request: Request): Response | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  try {
    if (new URL(origin).origin === new URL(request.url).origin) return null;
  } catch {
    // A malformed Origin cannot be same-origin.
  }
  return problem(403, "cross-origin", "Cross-origin request rejected");
}
