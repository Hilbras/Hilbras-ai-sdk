#!/usr/bin/env node
/**
 * Regenerates the provider table in the docs guide from the catalog.
 *
 * The table was hand-written and said 22 rows while the catalog had 27 — the
 * exact drift `check:facts` cannot catch, because it validates `stats.json`
 * rather than prose. Generating the table from the same file the SDK reads is
 * the only version of this that stays true.
 *
 * Runs with `--check` in CI to fail on a stale table.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../../..");
const catalogFile = join(repoRoot, "packages/sdk/src/catalog/provider-catalog.ts");
const docFile = join(repoRoot, "apps/web/src/content/docs/docs/guides/providers.md");

const source = readFileSync(catalogFile, "utf8");
const catalog = JSON.parse(source.slice(source.indexOf("{"), source.lastIndexOf("}") + 1));

const START = "| Id | Provider | Endpoint | Env variable | Models |";
const HEADER = [
  START,
  "|---|---|---|---|---|",
].join("\n");

const rows = Object.entries(catalog.providers).map(([id, provider]) => {
  const endpoint = provider.baseUrl.includes("{")
    ? `\`${provider.baseUrl}\``
    : `\`${provider.baseUrl}\``;
  const env = provider.envKey ? `\`${provider.envKey}\`` : "—";
  return `| \`${id}\` | ${provider.name} | ${endpoint} | ${env} | ${provider.models.length} |`;
});

const table = [HEADER, ...rows].join("\n");

const doc = readFileSync(docFile, "utf8");
const start = doc.indexOf(START);
if (start === -1) {
  console.error(`providers.md has no table starting with "${START}"`);
  process.exit(1);
}
const end = doc.indexOf("\n\n", start);
const next = doc.slice(0, start) + table + doc.slice(end);

if (process.argv.includes("--check")) {
  if (next !== doc) {
    console.error("apps/web/src/content/docs/docs/guides/providers.md is stale.");
    console.error("Run `pnpm --filter @hilbras/sdk gen:providers-doc` and commit the result.");
    process.exit(1);
  }
  console.log(`providers doc: up to date (${rows.length} providers)`);
  process.exit(0);
}

writeFileSync(docFile, next);
console.log(`providers doc: wrote ${rows.length} providers`);
