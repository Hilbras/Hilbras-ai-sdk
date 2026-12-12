# Site & docs upgrade — full plan

Status: **complete** (2026-12-12) — all nine work items merged as #162
Scope: every public page on `sdk.hilbras.com`, plus the SEO layer underneath it.
Baseline: 10 pages, Lighthouse SEO 1.00, 0 of 28 providers live-verified.

Follow-up (2026-12-12, #164 + #165): the visual layer was still stock Starlight,
so the docs gained a real Expressive Code config (`apps/web/ec.config.mjs`) and a
structure pass on top of the tokens. The same work uncovered a build bug that had
already shipped: Astro's content cache pins content-hashed asset filenames into
page HTML, so 12 of 17 pages referenced a stylesheet the build never emitted and
rendered with no code-block styling at all. `scripts/clear-content-cache.mjs` now
runs before every build, and `check-links.mjs` verifies referenced `_astro`
assets exist — it previously checked only page `href`s, which is why the guard
stayed green on a site whose code blocks had no styling.

This plan covers the two approved decisions:

- changelog and error pages are **generated from source** with a CI staleness check;
- the landing page gains a **measured-facts band plus a link to the verification
  matrix**, with no new unverifiable claims.

## 1. Where the site stands

| | Now |
|---|---|
| Pages | 10 (1 landing + 9 docs) |
| Docs depth | ~120 lines average |
| Companion packages documented | `ai-bridge` 3 mentions, `ai-middleware` 3, `codemod` **0**, `protocol` 1 |
| Changelog page | none |
| Error reference | a 9-row table in `api.md`, no recovery guidance |
| Examples | none runnable end to end |
| Docs `og:image` | **absent** (`grep -c` = 0) |
| Docs JSON-LD | **absent** |
| Internal links from 6 of 9 docs pages | **0** |
| Sitemap `lastmod` | absent |
| Stale provider counts in prose | 2 pages still say "22 providers" (catalog has 28) |

## 2. Gaps, ranked

1. **Companion packages are near-invisible.** `@hilbras/codemod` ships a `bin`
   (`hilbras-codemod`) and has zero site presence.
2. **No changelog page.** 68 release sections exist in the file; none are published.
3. **No error reference.** Callers get `ProviderRequestError` with no guidance.
4. **No runnable examples.** Every snippet is a fragment.
5. **The landing page proves nothing** — no measured numbers, no matrix link.
6. **Docs are a set of leaves.** Six pages link to no sibling, so there is no
   internal authority flow.
7. **SEO gaps**: docs lack `og:image`/JSON-LD; sitemap lacks `lastmod`; two
   descriptions are stale.
8. **Changelog source is inconsistent**: 61 `## [x.y.z]` headings and **7 plain
   `## 5.x.y`** headings with **no dates** — and the plain ones are the newest.

## 3. The governing rule

**Anything numeric or enumerable is generated, never typed.** This repo has
already shipped a stale version badge, a wrong test count, 27 dead links, and a
provider table with 22 rows for a 27-provider catalog. Every one was prose that
should have been derived. Each generator ships with `--check` in CI.

## 4. Work items

### W1 — Generated changelog page

- `tools/gen-docs-pages.mjs` parses `packages/sdk/CHANGELOG.md` into
  `apps/web/src/content/docs/docs/changelog.md`.
- Handles **both** heading forms (`## [x.y.z] - date` and bare `## x.y.z`), and
  renders a missing date as unknown rather than inventing one.
- Frontmatter carries the newest version as the description.
- `--check` fails CI when the page is stale.
- **First fix the source**: give the 7 undated 5.x headings their release dates
  from git tags, so the generated page is complete.

### W2 — Generated error reference

- Same generator reads `packages/sdk/src/errors/index.ts`: class name, constructor
  parameters, and the `hint` each one carries.
- Emits a table plus a per-class section: **when it is raised**, **what to do**.
  "When it is raised" comes from grepping the throw sites; "what to do" from the
  `hint` the code already builds.
- **This is where the "hint nobody reads" lesson pays off**: the page surfaces the
  hints that already exist in the code, so they stop being invisible.

### W3 — Bridge & middleware guide

- `docs/guides/bridge.md`: both directions, with real signatures
  (`createAiSdkProvider`, `createHilbrasMiddleware`, `withHilbrasPolicies`) read
  from `packages/ai-*/src/index.ts`.
- States plainly which direction to choose and why.

### W4 — Codemod page

- `docs/guides/codemod.md`: the `hilbras-codemod` bin, what
  `rewriteNodeImports` moves (`loadConfig`, `RequestSigner`, …) and what it
  deliberately does not touch.
- Content read from `packages/codemod/src/index.ts`, not imagined.

### W5 — Runnable examples

- `docs/examples.md` with 4 recipes: streaming, budget + fallback, structured
  output with a schema library, and multi-modal.
- Every block passes `check:docs` against the built package.

### W6 — Landing: measured facts band

- New `h2` band "Measured, not asserted" reading `stats.json`: tests, providers,
  root gzip size, runtime deps.
- Links to `/docs/providers-verified/` with the honest count (0 of 28 today).
- Restructure so each band has one `h2` (currently one `h2`, six orphan `h3`).

### W7 — SEO technical layer

- **`Head.astro` override** so docs pages emit `og:image`, `twitter:image`,
  `TechArticle` JSON-LD and `BreadcrumbList`.
- **`lastmod` in the sitemap** from each content file's git mtime.
- **Fix the two "22 providers" descriptions** — generated from the catalog.
- Verify each with `grep` against `dist/`, not by assumption.

### W8 — FAQ / limits page

- One page answering the questions the caveats already imply: which providers
  actually work, what the budget cannot bound, whether the console is hosted.
- Every answer links to the page or matrix row that substantiates it.

### W9 — Gates

- Both generators wired into `ci.yml` with `--check`.
- A link check over the built site: every internal `href` resolves.
- Lighthouse stays at SEO 1.00 on all pages.

## 5. Order and why

| # | Item | Rationale |
|---|---|---|
| 1 | W1 (incl. changelog source fix) | Cheapest, and validates the generator pattern |
| 2 | W2 | Same generator; surfaces hints that already exist |
| 3 | W7 | Small, technical, measurable — and fixes real defects |
| 4 | W3, W4 | Companion packages, read from source |
| 5 | W5, W8 | Content |
| 6 | W6 | Landing, after the facts it cites exist |
| 7 | W9 | Gates last, over everything |

## 6. Definition of done

1. 17+ public pages, every one with `og:image`, canonical and JSON-LD.
2. Changelog and error pages generated, with `--check` green in CI.
3. No page in the tree has zero internal links.
4. Zero stale counts in prose: every number on the site traces to a generator.
5. Sitemap carries `lastmod`.
6. Every example block compiles via `check:docs`.
7. Lighthouse SEO 1.00 on every page; link check clean.

## 7. What this will not do

- **Not fix ranking.** `sdk.hilbras.com` has no backlinks and no domain history.
  On-page excellence is necessary, not sufficient — outranking a 50M-download
  incumbent is a links-and-authority problem.
- **Not fabricate proof.** With 0 of 28 providers live-verified, no page will
  claim otherwise. The FAQ leads with that.
- **Not add a blog or tutorials.** Both would require claims the evidence does
  not yet support.
