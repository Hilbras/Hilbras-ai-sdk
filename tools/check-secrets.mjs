import { execSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const files = execSync("git ls-files -z", { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);

const skip = [
  /^vendor\//,
  /^node_modules\//,
  /\/tests?\//,
  /\.(png|jpg|jpeg|gif|webp|avif|ico|woff2?|ttf|pdf|zip|gz|tgz)$/i,
  /^pnpm-lock\.yaml$/,
];

const patterns = [
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/],
  ["aws access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["github token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["stripe live key", /\bsk_live_[A-Za-z0-9]{24,}\b/],
  ["slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
];

const hits = [];

for (const file of files) {
  if (skip.some((pattern) => pattern.test(file))) continue;

  let size;
  try {
    size = statSync(file).size;
  } catch {
    continue;
  }
  if (size > 1_000_000) continue;

  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }

  for (const [name, pattern] of patterns) {
    if (pattern.test(text)) hits.push(`${file}: ${name}`);
  }
}

if (hits.length > 0) {
  console.error("secret scan failed:");
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}

console.log(`secret scan: ${files.length} tracked files, no matches`);
