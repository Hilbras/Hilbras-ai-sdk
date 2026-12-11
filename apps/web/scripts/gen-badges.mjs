#!/usr/bin/env node
/**
 * Emits shields.io endpoint documents from `src/data/stats.json`.
 *
 * A hand-typed badge is the exact thing that went stale here before: the
 * package once shipped a `version-3.7.0` badge while the package was 3.8.x, and
 * a `2070 tests` badge afterwards. These files are written at build time from
 * the same generated stats the page uses, so a badge cannot disagree with the
 * site or with the repository.
 *
 * shields.io's "endpoint" badge consumes the schema below:
 *   https://shields.io/badges/endpoint-badge
 *
 * Files land in `public/badges/` and are served as static assets:
 *   /badges/version.json   /badges/tests.json   /badges/providers.json
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const webRoot = resolve(import.meta.dirname, "..");
const stats = JSON.parse(readFileSync(join(webRoot, "src/data/stats.json"), "utf8"));

const outDir = join(webRoot, "public/badges");
mkdirSync(outDir, { recursive: true });

/** shields.io endpoint schema: label, message, colour, optional logo. */
const badge = (label, message, color, link) => ({
  schemaVersion: 1,
  label,
  message: String(message),
  color,
  ...(link ? { link } : {}),
});

const files = {
  // The version badge reads npm, not the repo, so it agrees with what people
  // can actually install; the tests badge has no external source, hence this.
  "tests.json": badge("tests", stats.testCount === null ? "unknown" : `${stats.testCount.toLocaleString("en-US")}`, "brightgreen"),
  "providers.json": badge("providers", stats.providerCount, "blue"),
  "adapters.json": badge("adapters", stats.adapterCount, "blue"),
};

for (const [name, content] of Object.entries(files)) {
  writeFileSync(join(outDir, name), `${JSON.stringify(content, null, 2)}\n`);
  console.log(`badges: ${name} -> ${content.message}`);
}
