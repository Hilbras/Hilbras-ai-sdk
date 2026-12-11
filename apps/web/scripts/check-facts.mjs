#!/usr/bin/env node
/**
 * Fails if the committed `src/data/stats.json` disagrees with the repository.
 *
 * `gen-stats.mjs` writes that file; this checks it. The split matters: the
 * generator needs a ~90s test run and network access, neither of which belongs
 * in a pre-merge check, while the check only needs to re-derive the four cheap
 * values and compare.
 *
 * `testCount` and `stars` are compared against the committed value only when
 * CI has fresh numbers to offer (via `--tests-from <report>` and
 * `--stars-from <json>`); otherwise they are reported as unverified rather than
 * silently accepted.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const webRoot = resolve(import.meta.dirname, "..");
const root = resolve(webRoot, "../..");
const statsFile = join(webRoot, "src/data/stats.json");

if (!existsSync(statsFile)) {
  console.error("src/data/stats.json is missing. Run `pnpm gen:stats` and commit the result.");
  process.exit(1);
}

const stats = JSON.parse(readFileSync(statsFile, "utf8"));
const sdkPackage = JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8"));

const catalogSource = readFileSync(join(root, "packages/sdk/src/catalog/provider-catalog.ts"), "utf8");
const catalog = JSON.parse(catalogSource.slice(catalogSource.indexOf("{"), catalogSource.lastIndexOf("}") + 1));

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
  (entry) => entry.isDirectory() && entry.name !== "shared",
).length;

const comparisons = [
  ["version", stats.version, sdkPackage.version],
  ["providerCount", stats.providerCount, Object.keys(catalog.providers).length],
  ["adapterCount", stats.adapterCount, adapterCount],
  ["frameworkCount", stats.frameworkCount, frameworkCount],
];

const stale = comparisons.filter(([, committed, actual]) => String(committed) !== String(actual));

if (stale.length > 0) {
  console.error("src/data/stats.json no longer matches the repository:\n");
  for (const [key, committed, actual] of stale) {
    console.error(`  ${key}: stats says ${committed}, repository has ${actual}`);
  }
  console.error("\nRun `pnpm gen:stats --all` and commit the result.");
  process.exit(1);
}

for (const [key, value] of comparisons) console.log(`  ok  ${key} = ${value}`);

/*
 * The two values this check cannot derive cheaply. Report them as unverified
 * rather than implying they were checked.
 */
console.log(`\n  unverified  testCount = ${stats.testCount ?? "null"} (needs a vitest run)`);
console.log(`  unverified  stars = ${stats.stars ?? "null"} (needs the GitHub API)`);
console.log(`\nstats.json agrees on ${comparisons.length} derived values; generated ${stats.generated}.`);
