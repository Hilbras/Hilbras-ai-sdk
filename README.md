<div align="center">

# Hilbras SDK

**One execution engine for every LLM provider.**

Routing, budgets, retries, circuit breaking, RBAC, and an SSRF guard — in a
single request path, with zero runtime dependencies.

[![npm](https://img.shields.io/npm/v/@hilbras/sdk?label=%40hilbras%2Fsdk)](https://www.npmjs.com/package/@hilbras/sdk)
[![provenance](https://img.shields.io/badge/provenance-SLSA%20v1-blue)](https://www.npmjs.com/package/@hilbras/sdk)
[![stars](https://img.shields.io/github/stars/Hilbras/Hilbras-ai-sdk?style=flat)](https://github.com/Hilbras/Hilbras-ai-sdk/stargazers)
[![license](https://img.shields.io/badge/license-MIT-green)](packages/sdk/LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A522.13-brightgreen)](packages/sdk/package.json)
[![runtime%20deps](https://img.shields.io/badge/runtime%20deps-0-brightgreen)](packages/sdk/package.json)
[![tests](https://img.shields.io/endpoint?url=https%3A%2F%2Fsdk.hilbras.com%2Fbadges%2Ftests.json)](https://github.com/Hilbras/Hilbras-ai-sdk/actions/workflows/ci.yml)
[![edge](https://img.shields.io/badge/root%20entry-edge--safe-blueviolet)](docs/adr/0005-edge-entries.md)

</div>

---

```bash
npm install @hilbras/sdk
```

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();
client.addProviderFromCatalog("openai", "gpt-4o-mini", process.env.OPENAI_API_KEY!);

const answer = await client.complete({
  provider: "openai",
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Explain CRDTs in two sentences." }],
});
```

Swap `"openai"` for any of the 22 catalog providers and the call is otherwise
identical. That is the whole point.

## Why this exists

Every provider ships its own SDK with its own retry semantics, its own error
shapes, and no shared notion of "this tenant has $5 left this month". Teams end
up wrapping each one in ad-hoc glue, and the glue is where spend leaks, retries
duplicate side effects, and SSRF bugs hide.

Hilbras puts the parts that must behave identically into **one execution path**,
so a policy set once applies everywhere — including to fallbacks, streams, and
multi-modal calls.

| | |
|---|---|
| **Policies, not glue** | Budgets, retries, timeouts, circuit breaking, and RBAC live in the engine, not in each call site. |
| **22 providers, one shape** | OpenAI, Anthropic, Gemini, Vertex, Azure, Bedrock, Groq, Mistral, Cohere, xAI, Together, Fireworks, Cerebras, DeepInfra, Perplexity, Hugging Face, DeepSeek, Ollama, Deepgram, ElevenLabs, Voyage AI, Cohere Rerank. |
| **Vercel AI SDK bridge** | `@hilbras/ai-bridge` turns any `LanguageModelV4` into an engine provider; `@hilbras/ai-middleware` adds policies inside `wrapLanguageModel`. |
| **Edge-safe by default** | The root entry has no static `node:` imports. Node-only helpers live in `@hilbras/sdk/node`. |
| **Zero runtime dependencies** | No transitive installs. Ten framework packages are optional peers you install only if you use them. |
| **Provenance-signed** | Published from CI through npm trusted publishing (OIDC) with SLSA provenance. |

## Usage

### Streaming

```ts fragment
for await (const chunk of client.stream({
  provider: "anthropic",
  model: "claude-sonnet-5",
  messages: [{ role: "user", content: "Write a haiku about queues." }],
})) {
  if (chunk.type === "text") process.stdout.write(chunk.text);
}
```

### Fallbacks and budgets

A request reserves against its worst-case cost before the provider is called, and
a fallback runs only if it is a declared, priced model:

```ts fragment
const client = new HilbrasClient({
  budget: { sessionBudget: 2.0 },
  policy: { allowFallback: true },
});

client.addProviderFromCatalog("openai", "gpt-4o", process.env.OPENAI_API_KEY!);
client.addProviderFromCatalog("groq", "llama-4-scout-17b-16e-instruct", process.env.GROQ_API_KEY!);

// Falls through only to models the provider declares and the budget can price.
const reply = await client.complete({
  provider: "openai",
  model: "gpt-4o",
  messages: [{ role: "user", content: "Summarize this ticket." }],
});
```

### Tools

```ts fragment
const result = await client.complete({
  provider: "openai",
  model: "gpt-4o",
  messages: [{ role: "user", content: "What's the weather in Lisbon?" }],
  tools: [
    {
      type: "function",
      function: {
        name: "get_weather",
        description: "Current weather for a city",
        parameters: {
          type: "object",
          properties: { city: { type: "string" } },
          required: ["city"],
        },
      },
    },
  ],
  toolChoice: "auto",
});
```

### Middleware

```ts
import { HilbrasClient } from "@hilbras/sdk";
import { authMiddleware, composeMiddlewares, loggingMiddleware } from "@hilbras/sdk";

const client = new HilbrasClient({
  middleware: composeMiddlewares(
    authMiddleware(() => process.env.API_KEY!),
    loggingMiddleware(), // defaults to console.log
  ),
});
```

## Providers

Every catalog provider is addressable by its id, and the helper tells you when an
endpoint needs a value only you have — an Azure resource host, a Vertex project,
a Bedrock region:

```ts fragment
client.addProviderFromCatalog("azure", "gpt-4o", key, {
  baseUrl: "https://my-resource.openai.azure.com",
  deployment: "prod-gpt4o",
});

client.addProviderFromCatalog("ollama", "my-model:7b", "", {
  allowInsecure: true,     // http://localhost must be opted into
  allowUnknownModel: true, // models you pulled are not in the catalog
});
```

Anything else — a proxy, a dedicated endpoint, a bespoke adapter — is a plain
`client.addProvider({ name, adapter, baseUrl, authentication, models })`.

## Measured, not asserted

Numbers from CI on the current release. Budgets are enforced gates, not targets:

| Metric | Budget |
|---|---|
| Engine overhead (p50) | 5 ms |
| Root entry (gzip) | 120 KB |
| Node entry (gzip) | 20 KB |
| Runtime dependencies | 0 |
| SDK test count | live in the badge above |

The live test count is the badge at the top of this file: it reads
`/badges/tests.json` from the deployed site, which regenerates the number on
every production build. Nothing to update after adding a test.

## Repository

A monorepo with two products and one contract:

| Path | What it is |
|---|---|
| `packages/sdk` | `@hilbras/sdk` — the engine |
| `packages/ai-bridge`, `packages/ai-middleware` | Vercel AI SDK compatibility, both directions |
| `packages/protocol` | shared zod schemas and OpenAPI |
| `apps/console` | Next.js control plane: workspaces, keys, encrypted credentials, budgets, usage, `/v1` proxy |
| `apps/web` | Astro landing page and documentation site |
| `vendor/ai` | pinned Apache-2.0 subset of the Vercel AI SDK (not published) |

```bash
pnpm install
pnpm build
pnpm test                                   # SDK + console + companion suites
pnpm check                                  # lint, typecheck, dependency boundaries, secret scan
pnpm --filter @hilbras/sdk check:docs       # typechecks every documented example
pnpm bench:overhead
```

CI runs the suite on Node 22 and Node 24; the branch requires both. Every
third-party action is pinned to a commit SHA, and releases publish through npm
OIDC trusted publishing with no long-lived token — see
[`docs/runbooks/release.md`](docs/runbooks/release.md).

## Security

- **SSRF guard on by default.** `http://`, loopback, private ranges, cloud
  metadata, and IPv4-embedded IPv6 (NAT64, SIIT, 6to4, Teredo, ISATAP) are
  rejected unless explicitly opted into. `PinnedDnsTransport` closes the
  DNS-rebinding window with a connect-time check.
- **Budgets fail closed.** An unpriced model cannot run under a configured
  budget, fallbacks included; reservations cover prompt and max output.
- **RBAC denies by default.** Unresolved token ceilings, prototype-chain role
  names, and body-supplied provider identities do not grant access.
- **Route helpers require authorization.** The Next.js, Astro, and Remix helpers
  throw at construction unless given an `onRequest` hook or an explicit
  `allowUnauthenticated: true`.

## Status and limits

`@hilbras/sdk` is **5.2.3**, MIT licensed, published with provenance.

Honest caveats, because they matter before you adopt it:

- **Provider support is verified per provider, and the matrix says which.**
  [`docs/provider-matrix.md`](docs/provider-matrix.md) is generated from a live
  conformance suite: a provider is marked `verified` only because a real call
  passed, with the date. Everything else is explicitly `unverified` — the request
  *shape* is tested with a mocked fetch, but no real call is recorded. The matrix
  regenerates nightly and CI fails if it goes stale, so it cannot quietly
  overstate support.
- **The catalog is generated data.** Model ids can lag a provider's own list; a
  stale id fails at your first call, not at registration.
- **The console is not deployed.** Its controls are tested locally; behaviour
  under real traffic is unproven.

Known gaps, tracked but not closed:

- OAuth providers and TOTP in the console (email/password and passkeys work).
- A crypto rotation drill against a real KMS.
- Golden streaming fixtures recorded from real provider traffic; the contract
  suite uses hand-written OpenAI and Anthropic fixtures today.
- One live call per provider with a real key — the last launch prerequisite.

## Documentation

- **[sdk.hilbras.com/docs](https://sdk.hilbras.com/docs/)** — quickstart, providers, and the v5 migration guide
- [`packages/sdk/README.md`](packages/sdk/README.md) — the published package README
- [`packages/sdk/CHANGELOG.md`](packages/sdk/CHANGELOG.md) — full version history
- [`docs/adr/`](docs/adr/) — the decisions behind the layout
- [`docs/runbooks/`](docs/runbooks/) — deploy and release procedures

## Contributing

Issues and pull requests are welcome. `pnpm check && pnpm test` must pass, and a
change to a documented example needs `check:docs`. If you touch a catalog entry,
add a row to `packages/sdk/tests/catalog-provider-matrix.test.ts` asserting the
exact URL and headers — that test is what caught twelve broken providers.

## License

MIT for first-party code. The vendored `ai` subset keeps its Apache-2.0 license
and attribution; see [`docs/adr/0002-licensing.md`](docs/adr/0002-licensing.md).
