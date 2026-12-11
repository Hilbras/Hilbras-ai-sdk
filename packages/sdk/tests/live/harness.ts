/**
 * Live conformance harness.
 *
 * The hermetic suite proves what each adapter *sends*. This proves what a real
 * provider *answers*, which is the one thing no amount of mocking can show.
 *
 * Three behaviours, and the reasons they are shaped this way:
 *
 * 1. **Skip without a key.** A spec whose credential is absent does not fail and
 *    does not silently pass: it is recorded as `unverified`, so the generated
 *    matrix says "no credential" instead of implying support.
 *
 * 2. **Record on success.** A passing call can write its response into
 *    `tests/fixtures/<provider>/`, so the hermetic suite can replay a real body
 *    instead of a hand-written one. Recording only happens when
 *    `HILBRAS_LIVE_RECORD=1`, so a normal CI run never mutates the tree.
 *
 * 3. **One file of truth.** `tests/live/verified.json` is generated from the run
 *    and committed; the README and the site read it. A provider is "verified"
 *    only because a spec passed, with the date recorded.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "vitest";

import type { LiveSpec } from "./specs.js";
import { liveSpecs } from "./specs.js";

const testsRoot = resolve(import.meta.dirname, "..");
const fixturesRoot = join(testsRoot, "fixtures");
const verifiedFile = join(testsRoot, "live", "verified.json");

export interface VerificationRecord {
  provider: string;
  /** `verified` means a real call passed; `unverified` means no credential. */
  status: "verified" | "unverified" | "failed";
  call: LiveSpec["call"];
  model: string;
  /** ISO date of the last passing run. */
  verifiedAt?: string;
  /** Why it is unverified, for the matrix. */
  reason?: string;
}

/** Read the previously committed results so a partial run does not erase them. */
export function readVerifications(): Record<string, VerificationRecord> {
  if (!existsSync(verifiedFile)) return {};
  try {
    const parsed = JSON.parse(readFileSync(verifiedFile, "utf8")) as VerificationRecord[];
    // Keyed by provider *and* call: a provider can have a verified `complete`
    // and an unverified `stream`, and collapsing them would hide that.
    return Object.fromEntries(parsed.map((record) => [`${record.provider}:${record.call}`, record]));
  } catch {
    return {};
  }
}

export function writeVerifications(records: Record<string, VerificationRecord>): void {
  // Stable order (by provider, then call), so the committed file only changes
  // when a status does.
  const ordered = Object.values(records).sort(
    (a, b) => a.provider.localeCompare(b.provider) || a.call.localeCompare(b.call),
  );
  writeFileSync(verifiedFile, `${JSON.stringify(ordered, null, 2)}\n`);
}

/** Whether a spec can run in this environment. */
export function credentialFor(spec: LiveSpec): string | undefined {
  const value = process.env[spec.envKey];
  // An empty string in CI is common (`KEY: ${{ secrets.X }}` with no secret set
  // in a fork); treat it as absent so the matrix says "no credential" rather
  // than reporting a provider failure.
  return value && value.trim().length > 0 ? value : undefined;
}

/** Fixture path for a recorded call: one file per provider and call. */
export function fixturePath(spec: LiveSpec): string {
  return join(fixturesRoot, spec.provider, `${spec.call}.json`);
}
export function recordFixture(spec: LiveSpec, body: unknown): void {
  if (process.env.HILBRAS_LIVE_RECORD !== "1") return;
  const path = fixturePath(spec);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify(
      { provider: spec.provider, model: spec.model, call: spec.call, recordedAt: new Date().toISOString(), body },
      null,
      2,
    )}\n`,
  );
}

/**
 * Registers one Vitest case per spec for a given call type.
 *
 * `run` receives the spec and the credential and makes the real call. It throws
 * on failure — including a provider that returns a body the adapter cannot
 * parse, which is exactly the failure this suite exists to find.
 *
 * Filtering by `call` matters: `complete`, `embed` and `rerank` have different
 * signatures, so one file must not collect another's specs.
 */
export function describeLive(
  suiteName: string,
  call: LiveSpec["call"],
  run: (spec: LiveSpec, credential: string) => Promise<unknown>,
): void {
  const matching = liveSpecs.filter((spec) => spec.call === call);

  /*
   * Vitest fails a suite that registered no test at all, and a call type can
   * legitimately have no runnable spec (nothing streams in the current list).
   * Register one explicit skip so the file is valid and the reason is visible,
   * rather than deleting the file and pretending the call type is covered.
   */
  if (matching.length === 0) {
    describe(suiteName, () => {
      it.skip(`no provider is specified for the "${call}" call yet`, () => {});
    });
    return;
  }

  describe(suiteName, () => {
    for (const spec of matching) {
      if (spec.skipReason) {
        it.skip(`${spec.provider}: ${spec.skipReason}`, () => {});
        continue;
      }

      const credential = credentialFor(spec);
      if (!credential) {
        // A skip with its reason, not a pass: the run output stays honest and
        // the matrix records "no credential".
        it.skip(`${spec.provider}: ${spec.call} ${spec.model} — no ${spec.envKey}`, () => {});
        continue;
      }

      it(
        `${spec.provider}: ${spec.call} ${spec.model}`,
        async () => {
          const body = await run(spec, credential);
          recordFixture(spec, body);
        },
        // A real provider call can be slow; the default 5s is too tight.
        60_000,
      );
    }
  });
}
