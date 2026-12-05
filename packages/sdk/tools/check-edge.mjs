import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "dist");
const entry = path.join(root, "index.js");
const seen = new Set();
const offenders = [];

function walk(file) {
  if (seen.has(file) || !fs.existsSync(file)) return;
  seen.add(file);
  const code = fs.readFileSync(file, "utf8");
  const pattern = /(?:^|[\s;}])(?:import|export)\s+(?:[^"'()]*?\s+from\s+)?["']([^"']+)["']/g;
  let match;
  while ((match = pattern.exec(code)) !== null) {
    const specifier = match[1];
    if (specifier.startsWith("node:")) {
      offenders.push({ file: path.relative(root, file), specifier });
      continue;
    }
    if (!specifier.startsWith(".")) continue;
    const target = path.resolve(path.dirname(file), specifier);
    for (const candidate of [target, `${target}.js`, path.join(target, "index.js")]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        walk(candidate);
        break;
      }
    }
  }
}

if (!fs.existsSync(entry)) {
  console.error(`edge check: missing ${entry}; run the build first`);
  process.exit(1);
}

walk(entry);

if (offenders.length > 0) {
  console.error("edge check failed: node: imports reachable from the root entry");
  for (const { file, specifier } of offenders) console.error(`  ${file} -> ${specifier}`);
  process.exit(1);
}

console.log(`edge-safe: ${seen.size} modules reachable from dist/index.js, no static node: imports`);
