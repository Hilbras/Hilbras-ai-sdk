#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { rewriteNodeImports } from "../dist/index.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: hilbras-codemod <files...>");
  process.exit(1);
}

let updated = 0;
for (const file of files) {
  const source = readFileSync(file, "utf8");
  const next = rewriteNodeImports(source);
  if (next !== source) {
    writeFileSync(file, next);
    updated += 1;
    console.log(`updated ${file}`);
  }
}

console.log(`${updated} file(s) updated`);
