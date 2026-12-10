#!/usr/bin/env node
/**
 * Idempotent entry point for `changesets/action`.
 *
 * The release workflow runs on every push to main, including pushes that only
 * merge CI or documentation. `changeset publish` must be a no-op when the
 * local version is already on the registry; otherwise the job fails with a 403
 * for a version that was published minutes earlier.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(
  readFileSync(new URL("../packages/sdk/package.json", import.meta.url), "utf8"),
);
const endpoint = `https://registry.npmjs.org/@hilbras%2fsdk/${pkg.version}`;

let response;
try {
  response = await fetch(endpoint, { headers: { accept: "application/json" } });
} catch (error) {
  console.error(
    `could not check the registry for @hilbras/sdk@${pkg.version}: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

if (response.ok) {
  console.log(`@hilbras/sdk@${pkg.version} is already published; nothing to do`);
  process.exit(0);
}
if (response.status !== 404) {
  console.error(`unexpected registry response ${response.status} for ${endpoint}`);
  process.exit(1);
}

execFileSync("pnpm", ["exec", "changeset", "publish"], { stdio: "inherit" });