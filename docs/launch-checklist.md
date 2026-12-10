# Launch checklist

Status: M0–M7 built; release and hosting are configured but not executed.

## 1. Repository gates

- [x] `pnpm install --frozen-lockfile`
- [x] `pnpm build` — 11 packages
- [x] `pnpm typecheck`
- [x] `pnpm lint`
- [x] `pnpm test --force` — 18 tasks, 0 cached (~2 min)
- [x] `pnpm check:boundaries` — dependency-cruiser clean
- [x] `pnpm check:secrets` — tracked first-party files
- [x] `pnpm check:edge` — no static `node:` imports from the SDK root

## 2. Package quality

- [x] `publint --strict`
- [x] `attw --pack --profile esm-only`
- [x] Bundle budgets: root ≤120 KB, node entry ≤20 KB, dist ≤1600 KB
- [x] SDK tarball packs `dist/` (405 files, ~334 KB)
- [ ] First npm publish (register this repository + `release.yml` as a trusted publisher; OIDC and provenance are configured)

## 3. Security

- [x] Envelope encryption: master key → workspace DEK → AES-256-GCM
- [x] Provider credentials never returned; ciphertext verified in Postgres
- [x] API keys hashed with SHA-256, constant-time compare, revocation/expiry
- [x] Rate limiting per key (429 + `Retry-After`), Postgres-backed
- [x] Turnstile on signup, fail-closed in production unless `HILBRAS_DISABLE_TURNSTILE=true`
- [x] HSTS, CSP, COOP/CORP, Referrer/Permissions policies on web and console
- [x] CI: CodeQL, OSV, CycloneDX SBOM, and a local secret scan (`pnpm check:secrets`, run in `ci.yml`; the gitleaks action needs an org licence and was removed)
- [ ] Crypto rotation drill against a real KMS
- [ ] Semgrep/ZAP run against a deployed staging environment

## 4. Console

- [x] Signup, login, session, passkeys (Better Auth)
- [x] Workspaces, scoped API keys (one-time secret)
- [x] OpenAI-compatible `/v1/models`, `/v1/chat/completions` (JSON + SSE)
- [x] OpenAPI 3.1 at `/api/openapi.json`
- [x] Usage events, monthly budgets, 402 before the provider call
- [x] Dashboard renders budget, usage, keys, providers
- [ ] OAuth providers enabled with real credentials
- [ ] TOTP enrolment UI and end-to-end test

## 5. Web and SEO

- [x] Astro landing + Starlight docs at `/docs`
- [x] Sitemap, robots.txt, llms.txt, JSON-LD, OG/Twitter metadata
- [x] Lighthouse gates: lab LCP ≤2.5s (median of 3), CLS ≤0.05, a11y/BP ≥0.95, SEO 1.0
- [ ] Field INP via RUM (lab TBT is too noisy to gate)
- [ ] Deployed domain verification and Search Console submission

## 6. Deploy prerequisites

- [ ] `DATABASE_URL` for the target Neon/Postgres branch
- [ ] `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`
- [ ] `HILBRAS_MASTER_KEY` (32 bytes, base64), stored in the platform secret manager
- [ ] `OPENAI_API_KEY` and any additional provider keys
- [ ] `TURNSTILE_SECRET_KEY` (required in production unless signup captcha is terminated at the edge and `HILBRAS_DISABLE_TURNSTILE=true` is set)
- [ ] `HILBRAS_DEFAULT_MONTHLY_BUDGET_USD` if new workspaces should start with a plan cap
- [ ] `id-token: write` on the release workflow and npm trusted publishing registered (no `NPM_TOKEN`)
- [ ] Migrations run with `drizzle-kit migrate` before promotion
- [ ] DNS for `hilbras.dev` and `console.hilbras.dev`

## 7. Post-deploy verification

```bash
curl -sf https://hilbras.dev/
curl -sf https://hilbras.dev/sitemap-index.xml
curl -sf https://hilbras.dev/llms.txt
curl -sI https://hilbras.dev/ | grep -iE 'content-security-policy|strict-transport'
curl -sf https://console.hilbras.dev/api/health
curl -sf https://console.hilbras.dev/api/openapi.json | head -c 80
```

## Deferred by design

- Golden stream fixtures from recorded provider traffic (fake-model contract tests cover the mapping today).
- Larger provider-matrix benchmark beyond OpenAI.
- Codemod for `ai` → `@hilbras/sdk` (the bridge is the supported path).
- SOC 2 / formal pen test.
