# ADR-0001: Stack and toolchain

- Status: Accepted
- Date: 2026-12-05

## Context

The rebuild unifies a zero-dependency TypeScript SDK with a subset of the Vercel AI SDK monorepo. The existing sources disagree on package manager, Node floor, TypeScript version, test runner, and build tool. A single baseline is required before importing code.

## Decision

- **Monorepo:** pnpm 12.14.0 workspaces + Turborepo 2.11 + Changesets.
- **Runtime baseline:** Node `^22.13 || ^24 || ^26`; ESM only.
- **Language:** TypeScript 6.0.2 (`tsc6`) for build and typecheck, `strict`, `verbatimModuleSyntax`, `isolatedModules`. TypeScript 7 native tooling is deferred until dependency-cruiser supports it.
- **Library build:** `tsc` for the SDK (preserves the current zero-dependency, per-file output), `tsdown` for new packages when bundling is needed.
- **Tests:** Vitest 5, separate node and edge projects; Playwright and axe later.
- **Lint/format:** oxlint + oxfmt at the root; package-local versions allowed during migration.
- **Web:** Astro 7 + Starlight for public content; Next.js 16 App Router for the console; Tailwind CSS 4; Motion 12 for islands.
- **API:** Hono with zod schemas and OpenAPI 3.1, mounted in Next for v1.
- **Data:** Neon Postgres + Drizzle; Upstash Redis; R2/S3 for artifacts; Inngest for jobs.
- **Hosting:** Vercel for web and API; Cloudflare for DNS/WAF/R2.

## Consequences

- `SDK.old` keeps its `tsc` build and its test suite; only workspace wiring changes.
- TypeScript 7 remains a future upgrade; the 6.0.2 baseline matches the upstream AI SDK and keeps dependency-cruiser working.
- The Node 18 support of the old SDK is dropped; the plan moves to Node 22.13.
- A future move to Cloudflare Workers requires the edge-safe entry split from M1 and does not block v1.

## Alternatives considered

- **npm workspaces:** simpler, but cannot express the upstream `ai` workspace graph and lacks pnpm's strictness.
- **Nx:** more powerful generators, unnecessary for a 5–10 package repo.
- **Rollup/tsup everywhere:** more configuration; `tsc` is sufficient for the engine.
- **Cloudflare end-to-end:** cheaper and faster at the edge, but Next 16 support is still the weak link for v1.
