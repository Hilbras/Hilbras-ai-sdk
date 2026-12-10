#!/usr/bin/env node
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { rewriteNodeImports } from "../dist/index.js";

// Guard the destructive path: refuse links and oversized inputs so a typo or a
// substituted path cannot rewrite something the caller did not mean to touch.
const MAX_BYTES = 4 * 1024 * 1024;

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: hilbras-codemod <files...>");
  process.exit(1);
}

let updated = 0;
const failures = [];

for (const file of files) {
  try {
    const info = lstatSync(file);
    if (info.isSymbolicLink()) {
      failures.push(`${file}: symbolic links are not rewritten`);
      continue;
    }
    if (!info.isFile()) {
      failures.push(`${file}: not a regular file`);
      continue;
    }
    if (info.size > MAX_BYTES) {
      failures.push(`${file}: ${info.size} bytes exceeds the ${MAX_BYTES}-byte limit`);
      continue;
    }
    const source = readFileSync(file, "utf8");
    const next = rewriteNodeImports(source);
    if (next !== source) {
      writeFileSync(file, next);
      updated += 1;
      console.log(`updated ${file}`);
    }
  } catch (error) {
    failures.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`${updated} file(s) updated`);

if (failures.length > 0) {
  for (const failure of failures) console.error(`error: ${failure}`);
  console.error(`${failures.length} file(s) failed`);
  process.exitCode = 1;
}
