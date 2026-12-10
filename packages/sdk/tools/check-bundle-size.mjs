#!/usr/bin/env node
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const entries = [
  { name: "root (edge)", path: "dist/index.js", limitKb: 120 },
  { name: "node entry", path: "dist/node.js", limitKb: 20 },
];

let failed = false;

for (const entry of entries) {
  const result = await build({
    entryPoints: [entry.path],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2023",
    external: ["node:*"],
    logLevel: "silent",
  });

  const bytes = result.outputFiles?.[0]?.contents;
  if (!bytes) throw new Error(`no bundle output for ${entry.path}`);

  const kb = gzipSync(bytes).length / 1024;
  const ok = kb <= entry.limitKb;
  console.log(`${ok ? "OK" : "FAIL"}: ${entry.name} is ${kb.toFixed(1)}KB gzip (max ${entry.limitKb}KB)`);
  failed ||= !ok;
}

if (failed) process.exit(1);
