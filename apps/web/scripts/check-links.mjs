#!/usr/bin/env node
/**
 * Fails if any internal link in the built site points at a page that does not
 * exist.
 *
 * This site has shipped 27 dead links once, from a README that referenced a
 * `docs/` tree the v5 rewrite had deleted. The guard that was supposed to catch
 * it had been pointed at those same deleted files and exited 0 without checking
 * anything. A link check over `dist/` is the version of that guard which cannot
 * be fooled by a moved directory: it tests what was actually built.
 *
 * Checks, per page in `dist/`:
 *   - `href` starting with `/` resolves to a file or a directory index
 *   - `#anchor` links whose target heading exists on the same page
 *   - every referenced `/_astro/*.css` and `/_astro/*.js` file exists
 *
 * The asset check exists because a stale Astro content cache once shipped pages
 * pointing at a hashed stylesheet the build never emitted. `href` links were all
 * fine, so this guard passed while twelve pages had unstyled code blocks. A
 * referenced asset is a link like any other and belongs in the same check.
 *
 * Not checked: external URLs (network, flaky), and `mailto:`/`tel:`.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const dist = new URL("../dist/", import.meta.url).pathname;

if (!existsSync(dist)) {
  console.error("dist/ does not exist — run `pnpm --filter @hilbras/web build` first");
  process.exit(1);
}

/** Every .html file in dist, as a dist-relative path. */
function pages(dir = dist, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      pages(full, acc);
    } else if (entry.name.endsWith(".html")) {
      acc.push(full);
    }
  }
  return acc;
}

/** Heading slugs Astro/Starlight generates, so an `#anchor` can be verified. */
function slugsIn(html) {
  const slugs = new Set();
  for (const match of html.matchAll(/<h[1-6][^>]*id="([^"]+)"/g)) slugs.add(match[1]);
  return slugs;
}

/** Resolve a site path to a dist file, allowing a directory index. */
function resolves(urlPath) {
  const clean = urlPath.split("?")[0].split("#")[0];
  const asFile = join(dist, clean.replace(/^\//, ""));
  if (existsSync(asFile) && statSync(asFile).isFile()) return true;
  const asIndex = join(asFile, "index.html");
  return existsSync(asIndex);
}

const allPages = pages();
const problems = [];
let linkCount = 0;
let assetCount = 0;
const assetsSeen = new Map();

for (const file of allPages) {
  const html = readFileSync(file, "utf8");
  const page = `/${relative(dist, file).replace(/index\.html$/, "").replace(/\\/g, "/")}`;
  const localSlugs = slugsIn(html);

  /*
   * Assets are collected separately from `href`s because a stylesheet lives in
   * `<link href>` and a script in `<script src>`. Only `_astro/` is checked: it
   * is the bundler's output, so a missing file there is always a build bug
   * rather than a hand-authored path that might legitimately be external.
   */
  for (const match of html.matchAll(/(?:href|src)="(\/_astro\/[^"]+\.(?:css|js))"/g)) {
    const asset = match[1];
    assetCount += 1;
    if (!assetsSeen.has(asset)) assetsSeen.set(asset, existsSync(join(dist, asset.replace(/^\//, ""))));
    if (!assetsSeen.get(asset)) problems.push(`${page} -> ${asset} (referenced asset missing)`);
  }

  for (const match of html.matchAll(/<a[^>]+href="([^"]+)"/g)) {
    const href = match[1];
    if (!href.startsWith("/") || href.startsWith("//")) continue;
    linkCount += 1;

    const [path, anchor] = href.split("#");
    if (path && !resolves(path)) {
      problems.push(`${page} -> ${href} (no such page)`);
      continue;
    }

    // An anchor on a different page can only be verified by loading that page.
    if (anchor && path && path !== page) {
      const target = join(dist, path.replace(/^\//, ""), "index.html");
      const file2 = existsSync(target) ? target : join(dist, path.replace(/^\//, ""));
      if (existsSync(file2) && statSync(file2).isFile()) {
        if (!slugsIn(readFileSync(file2, "utf8")).has(anchor)) {
          problems.push(`${page} -> ${href} (no such heading)`);
        }
      }
    } else if (anchor && !localSlugs.has(anchor)) {
      problems.push(`${page} -> ${href} (no such heading on this page)`);
    }
  }
}

console.log(
  `link check: ${linkCount} internal links and ${assetCount} asset references across ${allPages.length} pages`,
);

if (problems.length > 0) {
  for (const problem of problems.slice(0, 25)) console.error(`  ${problem}`);
  if (problems.length > 25) console.error(`  … and ${problems.length - 25} more`);
  process.exit(1);
}

console.log("link check: all internal links and assets resolve");
