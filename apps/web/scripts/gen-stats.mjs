#!/usr/bin/env node
/**
 * Writes the numbers the public page shows into `src/data/stats.json`, so no
 * count is typed by hand.
 *
 * Why this exists: the page advertises a version, a provider count, an adapter
 * count, a framework count, a test count and a star count. Every one of those
 * has gone stale in this project at least once — a `version-3.7.0` badge on a
 * 3.8.x package, a test badge wrong by hundreds, a catalog count that lagged.
 * A number that is written by hand is a number that will be wrong later.
 *
 * Sources, in order of reliability:
 *
 *   version, providerCount, adapterCount, frameworkCount   files in the repo
 *   testCount                                             a real vitest run
 *   stars                                                 GitHub's API
 *
 * The first four are cheap and always recomputed. The test run takes ~90s, so
 * it is skipped unless `--tests` is passed or the value has never been
 * recorded; CI runs it once per push and commits nothing, and the *release*
 * workflow is where the committed value changes. Stars come from the network:
 * a failed request keeps the previous value rather than writing a zero.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const webRoot = resolve(import.meta.dirname, "..");
const root = resolve(webRoot, "../..");
const outFile = join(webRoot, "src/data/stats.json");

const args = new Set(process.argv.slice(2));
/*
 * The test count is the only value that needs a real suite run (~90s), so it is
 * opt-in. Production builds enable it through the environment (see the Vercel
 * project settings); local and PR builds keep the committed value instead of
 * paying 90 seconds to recompute a number that has not changed.
 */
const wantTests = args.has("--tests") || args.has("--all") || process.env.HILBRAS_MEASURE_TESTS === "1";
const wantStars = args.has("--stars") || args.has("--all") || process.env.HILBRAS_MEASURE_STARS === "1";

const previous = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : {};

// ─── Files in the repo ──────────────────────────────────────────────────────

const sdkPackage = JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8"));

const catalogSource = readFileSync(join(root, "packages/sdk/src/catalog/provider-catalog.ts"), "utf8");
const catalog = JSON.parse(catalogSource.slice(catalogSource.indexOf("{"), catalogSource.lastIndexOf("}") + 1));

/*
 * `export class OpenAIAdapter implements AIProvider {` — an end anchor fails
 * because of the trailing clause, and the name filter excludes the two helpers
 * in the same directory (AwsSigV4, TextToolCallParser).
 */
const adapterCount = readdirSync(join(root, "packages/sdk/src/adapters"))
  .filter((file) => file.endsWith(".ts"))
  .reduce(
    (total, file) =>
      total +
      (readFileSync(join(root, "packages/sdk/src/adapters", file), "utf8").match(/^export class \w+Adapter\b/gm) ?? [])
        .length,
    0,
  );

const frameworkCount = readdirSync(join(root, "packages/sdk/src/frameworks"), { withFileTypes: true }).filter(
  // `shared` holds helpers, not a framework entry point.
  (entry) => entry.isDirectory() && entry.name !== "shared",
).length;

// ─── Tests: a real run, not a grep ─────────────────────────────────────────

function measureTests() {
  const report = join(webRoot, "node_modules/.cache/vitest-stats.json");
  mkdirSync(dirname(report), { recursive: true });

  /*
   * `spawnSync`, not `execFileSync`: a failing suite exits non-zero, and
   * `execFileSync` would throw and discard the report — but a failing run still
   * wrote a complete test count, and that count is the truth about how many
   * tests exist. Whether they pass is the CI gate's job, not this script's.
   */
  const run = spawnSync(
    "pnpm",
    ["--filter", "@hilbras/sdk", "exec", "vitest", "run", "--reporter=json", `--outputFile=${report}`],
    { cwd: root, stdio: "ignore", timeout: 15 * 60_000 },
  );

  try {
    const result = JSON.parse(readFileSync(report, "utf8"));
    if (typeof result.numTotalTests !== "number") throw new Error("vitest JSON has no numTotalTests");

    /*
     * Trust the report, not the exit code. `vitest --reporter=json` exits 1 when
     * the typechecker plugin is active even though `success: true` and every
     * test passed — so keying off `status` logged a false failure on every
     * build. `success` and `numFailedTests` are the report's own verdict.
     */
    if (result.success === false || (result.numFailedTests ?? 0) > 0) {
      console.warn(
        `stats: the suite reported ${result.numFailedTests ?? "?"} failure(s); using its count (${result.numTotalTests})`,
      );
    }
    return result.numTotalTests;
  } catch (error) {
    console.warn(`stats: could not measure tests (${error instanceof Error ? error.message : error})`);
    return previous.testCount ?? null;
  }
}

// ─── Stars: network, and a stale value beats a wrong one ───────────────────

async function measureStars() {
  try {
    /*
     * An unauthenticated request is rate-limited to 60/hour per IP, which CI
     * runners share. The workflow passes GITHUB_TOKEN, so use it when present;
     * locally the call is anonymous and that is fine.
     */
    const headers = { accept: "application/vnd.github+json", "user-agent": "hilbras-sdk-site" };
    if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

    const response = await fetch("https://api.github.com/repos/Hilbras/Hilbras-ai-sdk", {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const body = await response.json();
    return typeof body.stargazers_count === "number" ? body.stargazers_count : previous.stars ?? null;
  } catch (error) {
    console.warn(`stats: could not read stars (${error instanceof Error ? error.message : error}); keeping ${previous.stars ?? "null"}`);
    return previous.stars ?? null;
  }
}

const stats = {
  version: sdkPackage.version,
  providerCount: Object.keys(catalog.providers).length,
  adapterCount,
  frameworkCount,
  testCount: wantTests ? measureTests() : previous.testCount ?? null,
  stars: wantStars ? await measureStars() : previous.stars ?? null,
  /** When these numbers were last derived; shown nowhere, useful in a diff. */
  generated: new Date().toISOString().slice(0, 10),
};

writeFileSync(outFile, `${JSON.stringify(stats, null, 2)}\n`);
console.log(
  `stats: version ${stats.version}, ${stats.providerCount} providers, ${stats.adapterCount} adapters, ` +
    `${stats.frameworkCount} frameworks, ${stats.testCount ?? "?"} tests, ${stats.stars ?? "?"} stars`,
);
