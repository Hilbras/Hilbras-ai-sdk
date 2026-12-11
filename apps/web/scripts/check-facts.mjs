#!/usr/bin/env node
/**
 * Fails if `src/data/site.ts` disagrees with the repository.
 *
 * A marketing page that states numbers is a page that goes stale. The previous
 * project shipped a `version-3.7.0` badge while the package was 3.8.x, and a
 * test count that was wrong by hundreds. This script re-derives the facts from
 * the source of truth and exits non-zero on a mismatch, so CI catches drift
 * instead of a visitor.
 *
 * `testCount` is deliberately excluded: it comes from a test run, not a file,
 * and CI already runs the suite.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const siteSource = readFileSync(join(import.meta.dirname, "../src/data/site.ts"), "utf8");

function stated(key) {
  const quoted = siteSource.match(new RegExp(`\\b${key}:\\s*"([^"]*)"`));
  if (quoted) return quoted[1];
  const numeric = siteSource.match(new RegExp(`\\b${key}:\\s*(\\d+)`));
  if (!numeric) throw new Error(`src/data/site.ts has no readable \`${key}\``);
  return numeric[1];
}

const sdkPackage = JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8"));

const catalogSource = readFileSync(join(root, "packages/sdk/src/catalog/provider-catalog.ts"), "utf8");
const catalog = JSON.parse(catalogSource.slice(catalogSource.indexOf("{"), catalogSource.lastIndexOf("}") + 1));

const adapters = readdirSync(join(root, "packages/sdk/src/adapters"))
  .filter((file) => file.endsWith(".ts"))
  .flatMap(
    (file) =>
      readFileSync(join(root, "packages/sdk/src/adapters", file), "utf8")
        // `export class OpenAIAdapter implements AIProvider {` — the trailing
        // clause rules out a `$` anchor, and the name filter excludes the two
        // helpers in the same directory (AwsSigV4, TextToolCallParser).
        .match(/^export class \w+Adapter\b/gm) ?? [],
  );

const frameworkCount = readdirSync(join(root, "packages/sdk/src/frameworks"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "shared").length;

const comparisons = [
  ["version", stated("version"), sdkPackage.version],
  ["providerCount", stated("providerCount"), Object.keys(catalog.providers).length],
  ["adapterCount", stated("adapterCount"), adapters.length],
  ["frameworkCount", stated("frameworkCount"), frameworkCount],
];

const stale = comparisons.filter(([, written, actual]) => String(written) !== String(actual));

if (stale.length > 0) {
  console.error("src/data/site.ts no longer matches the repository:\n");
  for (const [key, written, actual] of stale) {
    console.error(`  ${key}: page says ${written}, repository has ${actual}`);
  }
  console.error("\nUpdate src/data/site.ts and run this again.");
  process.exit(1);
}

for (const [key, value] of comparisons) console.log(`  ok  ${key} = ${value}`);
console.log(`\nsite.ts agrees with the repository on ${comparisons.length} values.`);
