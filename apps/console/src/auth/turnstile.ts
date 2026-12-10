export interface TurnstileOptions {
  secret?: string;
  ip?: string;
  fetchImpl?: typeof fetch;
}

export async function verifyTurnstile(
  token: string | undefined,
  options: TurnstileOptions = {},
): Promise<boolean> {
  const secret = options.secret ?? process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // Missing configuration disables the gate in development, but a
    // production deployment must opt out explicitly rather than silently
    // losing captcha protection (audit hardening).
    if (
      process.env.NODE_ENV === "production" &&
      process.env.HILBRAS_DISABLE_TURNSTILE !== "true"
    ) {
      return false;
    }
    return true;
  }
  if (!token) return false;

  const body = new URLSearchParams({ secret, response: token });
  if (options.ip) body.set("remoteip", options.ip);

  try {
    const response = await (options.fetchImpl ?? fetch)(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body },
    );
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  } catch {
    return false;
  }
}
