#!/usr/bin/env node
/**
 * Turns a Vitest JSON report of a live run into `tests/live/verified.json`.
 *
 * Why not a custom Vitest reporter: the JSON reporter already carries each
 * test's full name and status, and deriving the matrix from that is auditable —
 * the artifact the matrix was built from can be inspected. A custom reporter
 * would hide the same information in a class.
 *
 * Status rules, and they are the point of the whole exercise:
 *
 *   passed        -> `verified`, with today's date
 *   failed        -> `failed`; the matrix publishes this and the generator exits 1
 *   skipped + reason mentioning "no <ENV>"
 *                 -> `unverified`, reason "no credential"
 *   skipped + reason otherwise
 *                 -> `unverified`, with that documented reason
 *
 * A skipped test is *never* recorded as verified. That is what makes "0 of 22"
 * honest today and "verified on <date>" meaningful later.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const sdkRoot = resolve(import.meta.dirname, "..");
const reportPath = process.argv[2] ?? join(sdkRoot, ".vitest-live.json");
const verifiedFile = join(sdkRoot, "tests/live/verified.json");

if (!existsSync(reportPath)) {
  console.error(`no Vitest report at ${reportPath}; run with --reporter=json --outputFile`);
  process.exit(1);
}

const report = JSON.parse(readFileSync(reportPath, "utf8"));

/*
 * Merge into what is already committed rather than replacing it: a nightly run
 * that only had an OpenAI key must not erase Anthropic's verification.
 */
const previous = existsSync(verifiedFile)
  ? JSON.parse(readFileSync(verifiedFile, "utf8"))
  : [];
const merged = new Map(previous.map((record) => [`${record.provider}:${record.call}`, record]));

const today = new Date().toISOString().slice(0, 10);

/**
 * Test names are `live: <call> <provider>: <rest>`, because Vitest joins the
 * suite and test names with a space (not `>`): the suite is `live: complete`
 * and the test is `openai: complete gpt-6-astra`.
 */
function parseName(fullName) {
  const match = fullName.match(/^live:\s*(\w+)\s+([\w-]+):\s+(.+)$/);
  if (!match) return null;
  return { suiteCall: match[1], provider: match[2], rest: match[3] };
}

let counted = 0;
for (const file of report.testResults ?? []) {
  for (const test of file.assertionResults ?? []) {
    const parsed = parseName(test.fullName);
    if (!parsed) continue;
    counted += 1;

    const { suiteCall, provider, rest } = parsed;
    /*
     * The call type comes from the suite for `complete`-style specs, but the
     * multi-modal file registers `embed` and `rerank` in separate suites, so the
     * suite name is the authority. The test name repeats it; prefer the suite.
     */
    const call = suiteCall;
    const modelMatch = rest.match(/^(?:complete|stream|embed|rerank|transcribe|speech)\s+(\S+)/);
    const model = modelMatch ? modelMatch[1] : "";

    let status;
    let reason;
    if (test.status === "passed") {
      status = "verified";
    } else if (test.status === "failed") {
      status = "failed";
      reason = (test.failureMessages ?? []).join(" ").slice(0, 200) || "call failed";
    } else {
      status = "unverified";
      reason = /no [A-Z_]+$/.test(rest) ? `no credential (${rest.split("no ").pop()})` : rest;
    }

    const key = `${provider}:${call}`;
    const existing = merged.get(key);

    merged.set(key, {
      provider,
      call,
      model: model || existing?.model || "",
      status,
      // Keep the previous date when a run did not re-verify, so "last verified"
      // never moves forward on a skip.
      ...(status === "verified" ? { verifiedAt: today } : existing?.verifiedAt ? { verifiedAt: existing.verifiedAt } : {}),
      ...(reason ? { reason } : {}),
    });
  }
}

const ordered = [...merged.values()].sort(
  (a, b) => a.provider.localeCompare(b.provider) || a.call.localeCompare(b.call),
);
writeFileSync(verifiedFile, `${JSON.stringify(ordered, null, 2)}\n`);

const verified = ordered.filter((r) => r.status === "verified").length;
const failed = ordered.filter((r) => r.status === "failed").length;
console.log(`live results: ${counted} cases, ${verified} verified, ${failed} failed -> ${verifiedFile}`);

// A failed live call is a bug in the SDK; make the nightly job red.
if (failed > 0) process.exit(1);
