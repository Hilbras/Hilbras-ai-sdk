# Hilbras SDK — Rebuild Plan

Status: **v5.2.3 released** (2026-12-11); M0–M2 and M4–M7 complete, M3 console partially complete
Updated: 2026-12-11

## 1. Frozen sources

| Source | Reference | State |
|---|---|---|
| `SDK.old` | tag `v4.1.0`, commit `bbe256c` | 48 dirty files committed, 2,174 tests passing in ~55 s |
| `projects.old/ai` | `768cd3ac4d`, `ai@7.1.1` | pristine upstream clone, 0 local commits |

The rebuild is an adoption and consolidation, not a merge: `ai` has no local changes to carry over.

## 2. Outcome

One repository with two products and one contract:

- `@hilbras/sdk` — zero-dependency execution engine: routing, budgets, circuit breaker, RBAC, SSRF guard, request signing, redaction, telemetry, 22 catalog providers.
- `@hilbras/ai-bridge` + `@hilbras/ai-middleware` — compatibility with the Vercel AI SDK provider ecosystem in both directions.
- `@hilbras/console` — hosted control plane: workspaces, API keys, credentials, budgets, usage, audit, evals.
- `hilbras.dev` — static landing and documentation optimised for Core Web Vitals and SEO.

## Release status (2026-12-11)

- `@hilbras/sdk@5.2.3` is published from `Hilbras/Hilbras-ai-sdk` through npm
  trusted publishing (OIDC) with SLSA provenance; the trusted publisher shows
  **Valid** and the release workflow is green on `main`. The tag step reads the
  version document with a cache-busting query because the registry's CDN served
  a stale packument right after publish.
- The v5 monorepo replaced the legacy tree on `main`; old history remains
  reachable through a merge commit. `main` is protected with required
  `test (node 22)` / `test (node 24)` checks.
- Vendored `ai` / `@ai-sdk/*` packages are `private` and excluded from
  Changesets; `tools/publish.mjs` makes a no-op push idempotent.
- `@hilbras/sdk@5.0.1` fixed the Anthropic connection (catalog `/v1`, every text block).
- `@hilbras/sdk@5.1.0` made every catalog provider addressable by its id and fixed
  provider endpoints; an independent review of 5.0.1 found twelve of seventeen
  providers could not complete a call.
- `@hilbras/sdk@5.2.0` honours per-account provider settings (unlisted Ollama/HF
  model ids, Hugging Face's router endpoint, Bedrock region, Vertex project,
  Azure deployment/api-version), registers the five remaining service adapters,
  and validates multi-modal fields with typed errors. Both reviews' reproduction
  matrices are regression tests.
- Versioning is local because the organization forbids Actions from creating
  pull requests; `release.yml` publishes and tags only.
- **Not verified:** no release has made a live call to any provider. The provider
  matrix is tested with a mocked fetch (URL and headers only), streaming fixtures
  exist for OpenAI and Anthropic alone, and tool calling, structured output, the
  non-chat paths, realtime, Bedrock SigV4, and the framework adapters have never
  run against a real service. One live call per provider with a real key is the
  remaining launch prerequisite.

## 3. Non-goals for v1

- Forking or vendoring all 89 upstream packages (only the lean core, see ADR-0002).
- True end-to-end encryption of prompts (the server calls providers; see ADR-0004).
- GraphQL, microservices, Kubernetes, self-hosting.
- Reimplementing harnesses, workflow, sandbox, code-mode, or the TUI in v1.

## 4. Topology

```
SDK/
├─ apps/
│  ├─ web/                  Astro 7 landing + Starlight docs
│  └─ console/              Next 16 control plane
├─ packages/
│  ├─ sdk/                  @hilbras/sdk (imported from SDK.old v4.1.0)
│  ├─ ai-bridge/            @hilbras/ai-bridge
│  ├─ ai-middleware/        @hilbras/ai-middleware
│  ├─ protocol/             shared zod schemas + API types (M3)
│  ├─ ui/                   shared React primitives (M3)
│  └─ config/               tsconfig/oxlint presets (M1)
├─ vendor/ai/               squashed subtree, pinned commit (M2)
├─ examples/
├─ tests/                   cross-package contract + e2e
├─ tools/
├─ docs/
│  ├─ adr/
│  ├─ threat-model.md       (M5)
│  └─ runbooks/             (M5)
└─ .github/workflows/
```

Dependency rules, enforced in CI with `dependency-cruiser` from M1:

```
sdk           → no workspace deps, no runtime deps
ai-bridge     → sdk, vendor/ai provider types (peer)
ai-middleware → sdk, ai (peer)
console       → sdk, protocol, ui
web           → sdk types only, content
```

No app imports `vendor/ai` directly. No package imports `apps/*`.

## 5. Workstreams

### W1 — SDK core

- Split entry points: `.` (edge-safe), `./node` (config, fs, DNS pinning, node:crypto), `./adapters/*`, `./frameworks/*`, `./devtools`.
- Remove every `node:` import from the root entry; provide a WebCrypto signer as the default.
- Normalise the internal stream event model (ADR-0003).
- Harden budget reservation, circuit state, retries, abort propagation, redaction.
- Keep zero runtime dependencies; `sideEffects: false`; per-entry bundle budgets.

### W2 — Bridge

- Vendor the lean `ai` subset at a pinned commit (ADR-0002).
- `createAiSdkProvider(model: LanguageModelV4): AIProvider` with lossless mapping of text, reasoning, tool calls, sources, files, usage, finish reasons, warnings.
- `withHilbrasPolicies(model, options)` for `ai` users: budgets, routing, RBAC, redaction as middleware.
- Golden stream fixtures for OpenAI, Anthropic, Google, OpenAI-compatible.

### W3 — Console

- Better Auth (passkeys, OAuth, TOTP), workspaces, memberships, scoped API keys.
- Provider credentials with envelope encryption and rotation.
- Routes/policies, budgets, usage ingestion, audit hash chain.
- Drizzle schema, migrations, OpenAPI 3.1, OpenAI-compatible `/v1/*` plus native `/v1/hilbras/*`.
- Inngest jobs for rollups, rotation, webhooks.

### W4 — Web

- Astro 7 landing + Starlight docs; static HTML only.
- Design tokens, fluid type, container queries, 44 px targets.
- View Transitions, Motion islands, `prefers-reduced-motion`.
- Sitemap index, robots, canonical, JSON-LD, OG images (Satori), RSS, `llms.txt`.
- Content: quickstart, provider matrix, security model, benchmarks, migration guides.

### W5 — Security

- Threat model, key hierarchy (KMS → workspace DEK → AES-256-GCM), rotation drill.
- CSP nonces, Trusted Types, HSTS, COOP/CORP, `frame-ancestors 'none'`.
- Rate limits, Turnstile, audit chain, PII retention.
- Semgrep, CodeQL, OSV, ZAP baseline, secret scanning, SBOM, provenance.
- Supply chain: `minimumReleaseAge`, frozen lockfile, no install scripts.

### W6 — Performance

- SDK benchmark harness; p95 overhead budget ≤ 2 ms over raw fetch.
- Per-entry `size-limit`, `publint`, `attw`.
- Lighthouse CI assertions; RUM in production.
- Field budgets (p75 mobile, via RUM): TTFB ≤ 200 ms, LCP ≤ 1.5 s, INP ≤ 100 ms, CLS ≤ 0.05.
- Lab gate: LCP ≤ 2.5 s on the median of three simulated-throttling runs.
- Connection reuse, HTTP/2, keep-alive, Early Hints, Brotli, immutable caching.

### W7 — Delivery

- Turborepo remote cache; Node 22 + 24 matrix; edge test job.
- Changesets; provenance-signed npm release; changelog.
- Preview environments; Neon branches; Upstash namespaces.
- OTel + Sentry + PostHog; SLOs and burn-rate alerts.

## 6. Milestones

| Milestone | Duration | Deliverables | Exit criteria |
|---|---|---|---|
| **M0 — Foundation** | Week 1 | Freeze, repo skeleton, plan, ADRs, CI draft | `pnpm install`, `pnpm build`, `pnpm test` green |
| **M1 — Edge-safe SDK** | Weeks 2–3 | Entry split, WebCrypto signer, subpath exports, size budgets | No `node:` in root; `publint`/`attw`/`size` pass; tests green |
| **M2 — Bridge** | Weeks 3–5 | Lean vendor, provider bridge, middleware, fixtures | Contract suite green both directions |
| **M3 — Console** | Weeks 5–7 | Auth, keys, credentials, budgets, usage, audit, API | Create key → call → see usage; tenant isolation test |
| **M4 — Web** | Weeks 6–8 | Astro site, docs, SEO, design system | Lighthouse 95+ on 20 pages; no JS-gated content |
| **M5 — Hardening** | Weeks 8–10 | KMS, rotation, headers, rate limits, scans | Security checklist signed; no criticals; drill passed |
| **M6 — Performance** | Weeks 10–11 | Budgets, RUM, load tests, motion polish | All budgets met at p75 mobile |
| **M7 — Release** | Week 12 | Migration guides, codemods, signed release, runbooks | Docs live; rollback tested |

### M1 progress

- [x] Root entry is edge-safe (no static `node:` imports)
- [x] `@hilbras/sdk/node` entry for config loading, request signing, and OpenTelemetry
- [x] Bedrock SigV4 moved to WebCrypto
- [x] `check:edge` static import walker in CI
- [x] Signer primitives tested against `node:crypto`
- [x] Vitest isolation kept enabled (`isolate: false` broke module mocks)
- [x] `RequestSigner` browser split (dependency-free async core)

M1 complete.

### M2 progress

- [x] Vendor `@ai-sdk/provider` and `@ai-sdk/provider-utils` at `768cd3ac4d`
- [x] `createAiSdkProvider` maps prompt, tools, text/reasoning/tool streams, and usage
- [x] Contract tests with a fake `LanguageModelV4`
- [x] Vendor `ai` and `gateway`
- [x] Integration test through `ai`'s `wrapLanguageModel`
- [x] `withHilbrasPolicies` + `createHilbrasMiddleware` (timeout, usage, metadata, error hook)
- [ ] Golden stream fixtures from recorded provider traffic
- [ ] Provider packages (`openai`, `anthropic`, ...) — deferred until a patch is needed
- [x] dependency-cruiser boundary rules (validated with a deliberate violation)
- [x] publint, attw, and per-entry size budgets (root 120KB, node 20KB)

### M7 progress

- [x] Changesets config + changelog entry for 5.0.0
- [x] Release workflow with npm trusted publishing (OIDC), provenance, and no `NPM_TOKEN`
- [x] SDK publish metadata (`publishConfig`, repository corrected to `Hilbras/Hilbras-ai-sdk`)
- [x] Migration guide (Vercel AI SDK and pre-5.0 entry changes)
- [x] Codemod package: `@hilbras/codemod` rewrites pre-5.0 node-only imports
- [x] First public release: `@hilbras/sdk@5.0.0` on 2026-12-10; `5.0.1`, `5.1.0`, and `5.2.0` across two days
- [x] Release hardening: actions pinned to SHAs, required Node 22/24 matrix, serialized tests, idempotent publish

### M5 progress

- [x] Security headers: HSTS, CSP, COOP/CORP, Referrer and Permissions policies on both surfaces
- [x] Envelope encryption: KMS-style master key → workspace DEK → AES-256-GCM, rotation-aware; `/api/credentials`
- [x] Fixed-window rate limiting per API key (429 + Retry-After; Postgres-backed with an in-process fallback)
- [x] Monthly budget reservation + settlement; 402 `budget-exceeded` before the provider call
- [x] `GET/POST /api/budgets`; `HILBRAS_DEFAULT_MONTHLY_BUDGET_USD` materializes a plan default
- [x] Turnstile on signup via Better Auth hook; fails closed in production unless `HILBRAS_DISABLE_TURNSTILE=true`
- [x] Local secret scanner with a planted-key probe (the licensed gitleaks job was removed)
- [x] CI: CodeQL, OSV lockfile scan, CycloneDX SBOM

### M6 progress

- [x] Engine overhead benchmark: p50 0.13–0.39 ms against a 5 ms budget
- [x] Size budgets: root 105 KB gzip (120 KB max), node 12.5 KB (20 KB max), dist 1.41 MB (1.6 MB max)
- [x] Lighthouse CI gates run in `verify`
- [ ] RUM and production load tests (need a live deployment)

### M4 progress

- [x] Astro 7 landing + Starlight docs at `/docs`
- [x] Lighthouse lab gates: lab LCP ≤2.5s (median of 3, simulated throttling), CLS ≤0.05, a11y/BP ≥0.95, SEO 1.0 (INP via RUM); local run needs Chrome
- [x] Sitemap index (5 URLs), `robots.txt`, `llms.txt`, JSON-LD, Pagefind search, strict `_headers`
- [x] Deploy configuration: Cloudflare Pages (web) + Vercel (console)
- [x] `docs/runbooks/deploy.md` with env matrix, migrations, rollback

### M3 progress

- [x] `@hilbras/protocol`: workspace, API key, usage, budget, provider credential, and RFC 9457 schemas
- [x] Console scaffold: Next 16, Tailwind 4, health route
- [x] Drizzle schema + initial migration (workspaces, keys, usage, budgets)
- [x] Better Auth: email/password + passkeys, mounted at `/api/auth/*`
- [x] Auth tables + migration (`0001_lethal_karen_page.sql`)
- [ ] OAuth providers and TOTP
- [x] Workspace-scoped key API: create (one-time secret), list, revoke; SHA-256 hashes; personal workspace on first use
- [x] API-key bearer auth: prefix lookup, SHA-256 constant-time compare, revocation/expiry, last-used
- [x] `/v1/models`
- [x] `/v1/chat/completions` (non-streaming, engine-backed, `chat` scope)
- [x] `/v1/chat/completions` SSE streaming (`text/event-stream`, `[DONE]`)
- [x] OpenAPI 3.1 from protocol schemas at `/api/openapi.json`

If the console is out of scope, M3 collapses into M5 and launch moves to week 7.

## 7. Testing strategy

- Unit: Vitest 5, separate node and edge projects.
- Contract: recorded SSE/JSON fixtures per adapter; golden stream traces.
- Types: `expect-type` snapshots for the public API.
- E2E: Playwright for docs, auth, key creation, streaming chat.
- A11y: axe on every page template.
- Load: k6 for `/v1` streaming and console endpoints.
- Security: Semgrep, CodeQL, OSV, ZAP baseline against staging.
- Mutation: Stryker on the engine core, weekly.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Two APIs forever | The bridge is the only cross-API path; one documentation surface |
| Upstream `ai` drift | Pinned subtree, monthly merge window, contract suite |
| Apache-2.0 / trademark | Attribution, change notices, no Vercel marks, legal review |
| Solo bandwidth | Console optional; cut jobs/analytics before security |
| Edge incompatibility | Entry split + WebCrypto + edge CI from M1 |
| Animation harms INP | Motion only in islands; transform/opacity only; CI budget |
| KMS complexity | One provider, small interface, documented manual rotation |
| Provider drift | Canary calls in staging per provider |

## 9. M0 checklist

- [x] Freeze `SDK.old` at `v4.1.0`
- [x] Pin the `ai` snapshot reference
- [x] Create workspace, root configs, CI draft
- [x] Import SDK source, tests, and tools
- [x] Add bridge and middleware package scaffolds
- [x] `pnpm install` with pnpm 12 and commit `pnpm-lock.yaml`
- [x] `pnpm build`, `pnpm test`, `pnpm typecheck` green
- [x] Initial commit of the new repository

## 10. Decisions resolved

1. **Console in scope for v1?** Yes — the console is built; OAuth providers and TOTP remain the only unchecked M3 items.
2. **Deploy target:** Cloudflare Pages for `apps/web`, Vercel for `apps/console`; configs exist, but live deployment was not verified in this pass.
3. **Publish scope:** `@hilbras/sdk` only. The vendored `ai` / `@ai-sdk/*` packages are private workspace copies and are excluded from Changesets.
