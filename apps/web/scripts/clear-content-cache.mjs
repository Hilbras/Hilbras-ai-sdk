#!/usr/bin/env node
/**
 * Removes Astro's content-layer cache before a build.
 *
 * Astro caches the rendered HTML fragment for every MDX entry. When Starlight
 * bundles the Expressive Code stylesheet it records the emitted asset filename
 * in that fragment, and the filename is a content hash. If the stylesheet
 * changes while the fragment stays cached, the cached fragment keeps pointing at
 * the old hash — and the build emits only the new file. The result is a page
 * that references a stylesheet which does not exist.
 *
 * That is not hypothetical: it shipped. Twelve of seventeen pages loaded
 * `ec.w36nc.css` (404) while `/docs/` loaded the real `ec.z1ncw.css`, so every
 * guide rendered with completely unstyled code blocks. A local build did not
 * reveal it because the cache survived there too, and the one page I opened
 * happened to have a fresh entry.
 *
 * Deleting the cache costs one full content build (~20 s here) and makes the
 * output a function of the sources alone. `check-assets.mjs` is the backstop for
 * the case where some other cache finds a new way to go stale.
 */
import { rmSync } from "node:fs";

const DIRS = [".astro", "node_modules/.astro"];

for (const dir of DIRS) {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`content cache: cleared (${DIRS.join(", ")})`);
