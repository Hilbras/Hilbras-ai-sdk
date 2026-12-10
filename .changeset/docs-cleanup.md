---
"@hilbras/sdk": patch
---

Remove dead documentation links and make the example guard real.

The packaged README linked to 16 `docs/*.md` files that no longer exist, and the
documentation example guard pointed at the same deleted files, so it exited with
"no examples extracted" and nothing was checked.

- The Documentation section now points at the live site (`hilbras.dev/docs`) and
  this repository's `CHANGELOG.md`; the feature table and version history no
  longer link to missing pages, and the v3.x release notes are collapsed into a
  pointer to `CHANGELOG.md`.
- Two claims that were not true of this package were removed: the `hilbras` CLI
  and `npx create-hilbras-app` (there is no `bin` entry and no CLI source).
- The guard now typechecks the README and the shipped docs-site pages, resolves
  `tsc6`, and marks before/after and cross-package snippets as explicit
  fragments instead of checking them in isolation. Running it found real drift:
  `loadConfig` and `RequestSigner` were still imported from the root entry (they
  live in `@hilbras/sdk/node`), `loggingMiddleware(console)` passed the wrong
  type, one block imported helpers it never used, and another imported
  `composeMiddlewares` without importing it.
- `pnpm --filter @hilbras/sdk check:docs` runs in `ci.yml` and `release.yml`.
- Removed five unreferenced mutation scripts from `packages/sdk/tools/`.
