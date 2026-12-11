#!/usr/bin/env node
/**
 * Verifies the console end to end against a real Postgres.
 *
 * The unit suite covers each route in isolation. What it cannot show is the
 * chain a deployment depends on: signup creates a session, the session can mint
 * an API key, and that key then authenticates a `/v1` call — four layers of the
 * stack that have to agree on one bearer credential.
 *
 * Run against a scratch database, never a shared one: it creates a user and a
 * key, and leaves them behind for inspection.
 *
 *   DATABASE_URL=postgres://... pnpm --filter @hilbras/console verify:e2e
 *
 * Assumes the console is already listening (see the runbook) and migrations are
 * applied.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Read `BETTER_AUTH_URL` from the app's own `.env` when the shell does not set
 * it. Next loads that file at runtime, so the console trusts that origin; a
 * script that only reads `process.env` picks a different default and gets a 403
 * on signup. Reading the same file is what keeps the two in agreement.
 */
function fromDotEnv(key) {
  try {
    const file = readFileSync(join(import.meta.dirname, "..", ".env"), "utf8");
    const match = file.match(new RegExp(`^${key}=(.*)$`, "m"));
    return match?.[1]?.trim().replace(/^["']|["']$/g, "") ?? undefined;
  } catch {
    return undefined;
  }
}

const base = process.env.CONSOLE_URL ?? "http://127.0.0.1:3000";
/*
 * The `Origin` sent with signup must be the origin Better Auth was configured
 * with (`BETTER_AUTH_URL`), not whichever host the script happens to dial. Both
 * name the same server, but the values have to match character for character or
 * signup is refused with 403 — which is what happened on the first run of this
 * script, dialling 127.0.0.1 against a `localhost` config.
 */
const origin = process.env.BETTER_AUTH_URL ?? fromDotEnv("BETTER_AUTH_URL") ?? base;
const email = `e2e-${randomUUID().slice(0, 8)}@example.test`;
const password = "correct-horse-battery-staple";

let failures = 0;
function check(label, ok, detail = "") {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

async function json(path, init) {
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}

// ─── Health ────────────────────────────────────────────────────────────────

console.log(`console e2e — ${base}`);
const health = await json("/api/health");
check("health responds 200", health.status === 200, `status ${health.status}`);
check("health names the service", health.body?.service === "hilbras-console");

// ─── Unauthenticated access is refused ────────────────────────────────────

const anonModels = await json("/api/v1/models");
check("anonymous /v1/models is 401", anonModels.status === 401, `status ${anonModels.status}`);

const anonKeys = await json("/api/keys", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
check("anonymous key creation is 401", anonKeys.status === 401, `status ${anonKeys.status}`);

// ─── Signup ───────────────────────────────────────────────────────────────

/*
 * `Origin` is required. Better Auth rejects a signup without it
 * (`MISSING_OR_NULL_ORIGIN`) as CSRF protection, which is correct: a browser
 * always sends it, and a script that does not is not a browser. `curl` appears to
 * work without it only because it also sends no `Sec-Fetch-Site`; fetch is
 * treated as cross-origin.
 */
const signup = await json("/api/auth/sign-up/email", {
  method: "POST",
  headers: { "content-type": "application/json", origin },
  body: JSON.stringify({ email, password, name: "E2E" }),
});
check("signup succeeds", signup.status === 200, `status ${signup.status}`);
check("signup returns a user", Boolean(signup.body?.user?.id));

// The session arrives as a Set-Cookie; carry it by hand so this stays a plain
// fetch script rather than depending on a cookie jar.
const cookies = signup.headers.getSetCookie?.() ?? [];
const sessionCookie = cookies.map((c) => c.split(";")[0]).join("; ");
check("signup sets a session cookie", sessionCookie.length > 0, sessionCookie ? "present" : "absent");

// ─── Key creation ─────────────────────────────────────────────────────────

const keyRes = await json("/api/keys", {
  method: "POST",
  headers: { "content-type": "application/json", cookie: sessionCookie },
  body: JSON.stringify({ name: "e2e key", scopes: ["chat"] }),
});
check("key creation succeeds", keyRes.status === 201, `status ${keyRes.status}`);
check("key returns a one-time secret", typeof keyRes.body?.secret === "string" && keyRes.body.secret.startsWith("hb_"));
check("key is stored under a workspace", Boolean(keyRes.body?.key?.workspaceId));

const secret = keyRes.body?.secret;

// ─── The key authenticates a /v1 call ────────────────────────────────────

if (secret) {
  const models = await json("/api/v1/models", { headers: { authorization: `Bearer ${secret}` } });
  check("/v1/models accepts the key", models.status === 200, `status ${models.status}`);
  check("/v1/models lists models", Array.isArray(models.body?.data) && models.body.data.length > 0);

  const bad = await json("/api/v1/models", { headers: { authorization: "Bearer hb_live_bad_xxx" } });
  check("/v1/models rejects a bad key", bad.status === 401, `status ${bad.status}`);

  const chat = await json("/api/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] }),
  });
  /*
   * No provider reachable from CI, so the useful assertion is that it is not a
   * 401/403: the key authenticated and the route ran. A 5xx from the upstream
   * call is the expected outcome and proves the credential layer passed.
   */
  check(
    "chat/completions passes authentication",
    chat.status !== 401 && chat.status !== 403,
    `status ${chat.status}`,
  );
}

console.log(failures === 0 ? "\nconsole e2e: all checks passed" : `\nconsole e2e: ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
