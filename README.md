# Hilbras SDK

Monorepo for the Hilbras AI engine and its products. **`@hilbras/sdk` 5.1.0** is
published on npm with SLSA provenance from
[`Hilbras/Hilbras-ai-sdk`](https://github.com/Hilbras/Hilbras-ai-sdk).

## Products

- **`packages/sdk`** — `@hilbras/sdk`, the provider-agnostic execution engine:
  routing, budgets, circuit breaking, RBAC, SSRF guard, request signing,
  redaction, telemetry, and 17 catalog providers (20 native adapters). Zero
  runtime dependencies; the root entry is edge-safe.
- **`packages/ai-bridge`** — `@hilbras/ai-bridge`, a `LanguageModelV4` to engine
  provider bridge for the Vercel AI SDK ecosystem.
- **`packages/ai-middleware`** — `@hilbras/ai-middleware`, Hilbras policies
  (timeout, usage, errors) inside `ai`'s `wrapLanguageModel`.
- **`packages/protocol`** — `@hilbras/protocol`, shared zod schemas and OpenAPI
  for the console and `/v1` API.
- **`packages/codemod`** — `@hilbras/codemod`, a private codemod for pre-5.0
  import rewrites.
- **`apps/web`** — Astro 7 landing and Starlight documentation at `/docs`.
- **`apps/console`** — Next 16 hosted control plane: workspaces, API keys,
  encrypted provider credentials, budgets, usage, and an OpenAI-compatible
  `/v1/chat/completions` proxy.
- **`vendor/ai`** — pinned Apache-2.0 subset of the Vercel AI SDK; not published
  (`private`).

## Install

```bash
npm install @hilbras/sdk
```

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();
client.addProviderFromCatalog("openai", "gpt-4.1-mini", process.env.OPENAI_API_KEY!);

const answer = await client.complete({
  provider: "openai",
  model: "gpt-4.1-mini",
  messages: [{ role: "user", content: "Hello" }],
});
```

## Breaking change in 5.0

Framework route helpers (`createChatHandler`, `createCompletionHandler`, Astro
endpoints, Remix actions) now refuse to construct without an authorization
decision. Supply an `onRequest` verifier, or opt out explicitly with
`allowUnauthenticated: true` when authentication happens in middleware or at the
gateway. See [`apps/web/src/content/docs/docs/guides/migration.md`](apps/web/src/content/docs/docs/guides/migration.md).

## Development

```bash
pnpm install
pnpm build
pnpm test          # 2,214 SDK tests, 44 console tests, plus companion packages
pnpm check         # lint, typecheck, dependency boundaries, secret scan
pnpm check:edge    # no static node: imports from the SDK root
pnpm bench:overhead
```

CI runs the required suite on Node 22 and Node 24. The SDK supports Node
`^22.13 || ^24 || ^26`; the root entry also runs on Bun, Deno, browsers, and
edge runtimes.

## Release

Releases use Changesets and npm trusted publishing (OIDC), with no long-lived
`NPM_TOKEN`. Every action is pinned to a commit SHA. See
[`docs/runbooks/release.md`](docs/runbooks/release.md) for the trusted-publisher
setup and the version flow.

## Site

`apps/web` builds a static landing and documentation site with a sitemap index,
`robots.txt`, `llms.txt`, Pagefind search, JSON-LD, and strict security headers.
Lighthouse budgets (lab LCP ≤ 2.5 s, CLS ≤ 0.05, accessibility/best-practices ≥ 0.95,
SEO 1.0) run in CI.

## Security

- `pnpm check:secrets` scans tracked first-party files; CodeQL, OSV, and a
  CycloneDX SBOM run in CI.
- Provider registration is SSRF-guarded (URL and resolved-address checks);
  realtime WebSockets validate DNS before connecting.
- RBAC fails closed on unresolved token ceilings, prototype-chain role names, and
  body-supplied provider identities.
- The console enforces envelope encryption for provider credentials, per-key rate
  limits backed by Postgres, conservative budget reservation/settlement, CSRF
  Origin checks, and fail-closed production auth/Turnstile configuration.

## Documentation

- [`PLAN.md`](PLAN.md) — architecture, milestones, and release status.
- [`docs/adr/`](docs/adr/) — decisions.
- [`docs/runbooks/`](docs/runbooks/) — deploy and release procedures.
- [`docs/launch-checklist.md`](docs/launch-checklist.md) — launch evidence.