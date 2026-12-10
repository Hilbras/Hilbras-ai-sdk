# Hilbras SDK

One repository for the Hilbras AI engine and its products.

- `packages/sdk` — `@hilbras/sdk`, the provider-agnostic execution engine (frozen from `SDK.old` v4.1.0).
- `packages/ai-bridge` — `@hilbras/ai-bridge`, Vercel AI SDK provider compatibility (M2).
- `packages/ai-middleware` — `@hilbras/ai-middleware`, Hilbras policies for `ai` users (M2).
- `vendor/ai` — pinned Apache-2.0 subset of the Vercel AI SDK (see `vendor/ai/PINNED.md`).
- `packages/codemod` — `@hilbras/codemod`, pre-4.2 import rewrite.
- `packages/protocol` — `@hilbras/protocol`, shared zod schemas for the console and API.
- `apps/web` — Astro landing and Starlight documentation at `/docs`.
- `apps/console` — hosted control plane (M3).

Read `docs/launch-checklist.md` for launch evidence and `PLAN.md` for the roadmap and `docs/adr/` for the decisions behind it.

## Security

`pnpm check:secrets` scans tracked first-party files. CI runs CodeQL, OSV,
gitleaks, and generates a CycloneDX SBOM.

## Quick start

```bash
pnpm install
pnpm build
pnpm test
```

