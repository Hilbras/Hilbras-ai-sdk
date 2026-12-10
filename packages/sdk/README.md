<p align="center">
  <img src="./brand/logo.svg" alt="@hilbras/sdk" width="96" height="96">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-5.2.2-blue" alt="version">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="license">
  <img src="https://img.shields.io/badge/node-%3E%3D22.13-brightgreen" alt="node">
  <img src="https://img.shields.io/badge/types-strict-blueviolet" alt="types">
  <img src="https://img.shields.io/badge/tests-2214%20passing-brightgreen" alt="tests">
  <img src="https://img.shields.io/badge/runtime%20deps-zero-brightgreen" alt="zero deps">
</p>

<h1 align="center">@hilbras/sdk</h1>

<p align="center">
  <strong>Provider-agnostic AI execution engine for TypeScript.</strong><br>
  Streaming, tool calling, structured output, circuit breaker, retry, reasoning normalization, cost enforcement, plugin system, RBAC, SLA monitoring, A/B testing, and SSRF-safe provider registration — for OpenAI, Anthropic, Gemini, Azure, Groq, Ollama, Bedrock, Vertex AI, Hugging Face, Deepgram, ElevenLabs, Voyage AI, Cohere, xAI, Together, and Fireworks. Zero runtime dependencies.<br>
  22 catalog providers are implemented by 25 adapter modules (shared helpers included).
</p>

---

## Why @hilbras/sdk?

Most LLM SDKs just wrap one provider's API. `@hilbras/sdk` is an **AI
Execution Engine** that optimizes, controls, validates, and observes every
request, even when you use only one provider.

```text
Application
     │
     ▼
┌───────────────────────────────────────────────┐
│              @hilbras/sdk                     │
│                                               │
│  Model Router          Execution Policies     │
│  Structured Output     Observability Hooks    │
│  Provider Abstraction  SSRF-safe Registration │
│  Streaming & Tools     Reasoning Normalizer   │
│  Circuit Breaker       Retry & Backoff        │
│  Token Counting        Cost Enforcement       │
│  Prompt Caching        Auto-Repair Output     │
│  Middleware Pipeline   Typed Errors           │
│  Plugin System         RBAC Access Control    │
│  SLA Monitoring        A/B Prompt Testing     │
│  Cost Alerts           Audit Logging          │
└──────────────────────┬────────────────────────┘
                       │
          ┌────────────┼────────────┐
          ▼            ▼            ▼
       OpenAI      Anthropic      Gemini
          │            │            │
        Groq         Ollama       Azure
```

**Zero runtime dependencies.** CI runs the suite on Node 22 and Node 24; the
declared minimum is Node 22.13 (`engines.node`).

The root entry is edge-safe as of v4.0.0: it has no static `node:` imports, and
the signer exposes an async WebCrypto path. Node-only helpers (`loadConfig`, the
synchronous `RequestSigner`, `OpenTelemetryExporter`) live in `@hilbras/sdk/node`.
Bun and Deno are not covered by CI — use the subpath entries there and report
compatibility issues.

> **Upgrading from v3?** v4.0 changed four defaults toward the secure option.
> Next.js handlers now default to `trustClientFields: false`, request signing
> defaults to profile `v2`, browser runtimes no longer read ambient environment
> credentials, and `complete()` settles budgets against reported usage. See the
> [CHANGELOG.md](CHANGELOG.md).

---

## Install

```bash
npm install @hilbras/sdk
```

For React bindings, install React itself (an optional peer dependency); the SDK
package is the same:

```bash
npm install @hilbras/sdk react react-dom
```

## Quick start

```typescript
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();

// One-line setup using the built-in catalog. The helper returns the catalog id,
// and that id is what requests name as `provider`.
client.addProviderFromCatalog("openai", "gpt-4o", process.env.OPENAI_API_KEY!);

// Streaming
for await (const chunk of client.stream({
  provider: "openai",
  model: "gpt-4o",
  messages: [{ role: "user", content: "Hello!" }],
})) {
  if (chunk.type === "text") process.stdout.write(chunk.text);
}

// Non-streaming
const reply = await client.complete({
  provider: "openai",
  model: "gpt-4o",
  messages: [{ role: "user", content: "Hello!" }],
});
```

### Providers with per-account endpoints

Most catalog entries work with just an id, model, and key. These need one more
value, and the helper throws with the exact call to use instead of registering a
host that cannot resolve:

```typescript
// Ollama: a local server (allowInsecure past the SSRF guard), and your own models
// are never in the catalog
client.addProviderFromCatalog("ollama", "my-model:7b", "", {
  allowInsecure: true,
  allowUnknownModel: true,
  contextWindow: 32_000,
});

// Hugging Face: the router takes any repository id, with the model in the body
client.addProviderFromCatalog("huggingface", "acme/private-model", hfToken, {
  allowUnknownModel: true,
});

// Azure: your own resource host, and the deployment and api-version your account uses
client.addProviderFromCatalog("azure", "gpt-4o", key, {
  baseUrl: "https://my-resource.openai.azure.com",
  deployment: "prod-gpt4o",
  apiVersion: "2024-10-21",
});

// Vertex AI: your project and location
client.addProviderFromCatalog("google-vertex", "google/gemini-3.8-flash", key, {
  baseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/my-project/locations/us-central1",
});

// Bedrock: SigV4 material and a region (the catalog host is a template)
client.addProviderFromCatalog("bedrock", "anthropic.claude-3-5-sonnet-20241022-v2:0", secretAccessKey, {
  region: "us-east-1",
  extraHeaders: { "x-aws-access-key-id": process.env.AWS_ACCESS_KEY_ID! },
});
```

Notes on the wire formats the adapters implement:

- **Gemini (AI Studio)** authenticates with `x-goog-api-key` and posts to
  `/v1beta/models/<model>:generateContent`.
- **Hugging Face** uses `https://router.huggingface.co/v1/chat/completions` with
  the model in the JSON body (its documented OpenAI-compatible router). A custom
  base URL keeps the legacy per-model path for dedicated Inference Endpoints.
- **Cohere** posts to `/v2/chat`; Voyage AI and Cohere Rerank use `/v1`.
- **Bedrock** substitutes the region into
  `https://bedrock-runtime.<region>.amazonaws.com` and refuses to register a host
  that still contains `{region}`.

The catalog now covers every service adapter that ships: `mistral`, `cerebras`,
`deepinfra`, `perplexity`, and `cohere-rerank` are addressable by id.
`openai-compatible` remains manual-only, since it needs your own endpoint.

---

## Configuration

### Per-client tokenizer

By default, token counting uses a heuristic word-based estimator. Pass a
custom tokenizer to scope it to a single client instance:

```typescript
import { HilbrasClient } from "@hilbras/sdk";

// Your BPE / tiktoken / ollama tokenizer
declare const yourTokenizer: { encode(text: string): number[] };
const tokenizer = {
  count(text: string): number {
    return yourTokenizer.encode(text).length;
  },
};

const client = new HilbrasClient({ tokenizer });

// Every request on this client uses your tokenizer
const reply = await client.complete({
  provider: "openai",
  model: "gpt-4o",
  messages: [{ role: "user", content: "Hello!" }],
});
```

> **v2.5.0+:** The global `setTokenizer()` / `getTokenizer()` singletons are
> deprecated. Use the per-client `tokenizer` config instead to avoid cross-client
> interference.

### Middleware

Wrap the transport with middleware for auth, logging, or custom transforms.
Middleware runs on **every** request (including retries) for the client:

```typescript
import { HilbrasClient } from "@hilbras/sdk";
import { authMiddleware, loggingMiddleware, composeMiddlewares } from "@hilbras/sdk";

const client = new HilbrasClient({
  middleware: composeMiddlewares(
    authMiddleware(() => process.env.API_KEY!),
    loggingMiddleware(), // defaults to console.log
  ),
});

// All requests go through both middleware layers
const reply = await client.complete({
  provider: "openai",
  model: "gpt-4o",
  messages: [{ role: "user", content: "Hello!" }],
});
```

You can also use `MiddlewareTransport` directly to wrap any transport:

```typescript
import {
  MiddlewareTransport,
  FetchTransport,
  authMiddleware,
  composeMiddlewares,
} from "@hilbras/sdk";

const transport = new MiddlewareTransport(
  new FetchTransport(),
  composeMiddlewares(authMiddleware(() => "my-key")),
);
```

---

## Configuration sources

v3.3 adds a typed configuration resolver with explicit precedence and
secret-safe diagnostics:

```typescript
import { HilbrasClient, createRuntimeSource } from "@hilbras/sdk";

const client = new HilbrasClient({
  configSources: [
    createRuntimeSource({ temperature: 0.3, maxRetries: 2 }),
  ],
});

console.log(client.getConfigDiagnostics());
```

See [Configuration](#configuration) and the [CHANGELOG.md](CHANGELOG.md).

---

## Features at a glance

| Feature | Summary | Docs |
|---|---|---|
| **Provider abstraction** | 22 catalog providers (OpenAI, Anthropic, Gemini, Azure, Groq, Ollama, Bedrock, Vertex AI, Hugging Face, Deepgram, ElevenLabs, Voyage AI, Cohere, Cohere Rerank, xAI, Together, Fireworks, Mistral, Cerebras, DeepInfra, Perplexity) | [Providers](https://hilbras.dev/docs/guides/providers/) |
| **Streaming** | Async iteration over text/reasoning/tool-call/usage/finish chunks | [Quickstart](https://hilbras.dev/docs/quickstart/) |
| **Tool calling** | Native function calling + text-embedded `<tool_call>` markup | [Quickstart](https://hilbras.dev/docs/quickstart/) |
| **Structured output** | Schema validation with automatic JSON repair | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Model routing** | Pick the best model across providers by task, cost, capabilities | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Circuit breaker** | Per-provider failure isolation with half-open recovery | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Retry & backoff** | Exponential backoff with jitter for 429/5xx/network errors | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Cost enforcement** | Atomic reservations bounded by `maxTokens`, per-request and session budgets, streaming included | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Plugin system** | Lifecycle hooks (onRequest/onResponse/onError) for extensibility | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **RBAC** | Role-based access control with provider/model restrictions and per-role rate limiting | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **SLA monitoring** | Latency, error rate, and availability tracking with breach alerts | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Cost alerts** | Configurable threshold alerts via webhook or callback | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **A/B prompt testing** | Compare prompt variants against datasets with built-in metrics | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Observability** | Typed lifecycle events for OpenTelemetry/Datadog/etc. | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **SSRF safety** | Default-reject `http://`, block cloud metadata across IPv4, IPv4-embedded IPv6 (NAT64, SIIT, 6to4, Teredo) and opt-in connect-time DNS pinning | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Error redaction** | API keys auto-redacted from provider error bodies | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Reasoning normalization** | Detect & normalize `<thinking>` / `<reasoning>` tags and native fields | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Per-client tokenizer** | Scoped BPE tokenizer per client instance — no global singletons | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Configuration resolver** | Typed layered configuration with strict validation and redacted diagnostics | [Configuration](#configuration) |
| **Authorization enforcement** | RBAC that actually evaluates, enforced tool policy, body-bound request signing with replay protection | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Middleware pipeline** | Transport-level middleware: auth headers, logging, custom request/response transforms | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **Agent framework** | ToolLoopAgent, ReActAgent, PlanAndExecuteAgent with approval, budget, cost tracking and JSON Schema validation of tool arguments | [`@hilbras/sdk/agent`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src/features/agent) |
| **Evaluation** | LLM output evaluation with built-in metrics (exact_match, similarity, toxicity) | [Types in `dist/`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src) |
| **React hooks** | `useChat`, `useCompletion`, `useCost` with streaming, abort, retry | [React](#react-hooks) |
| **Framework hooks** | Vue, Svelte, Solid, Qwik, Angular, Next.js, Astro, Remix | [`@hilbras/sdk/react`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src/frameworks) |
| **RAG primitives** | VectorStore, Retriever, RAGPipeline, chunking | [`@hilbras/sdk/rag`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src/features/rag) |
| **Provider catalog** | Runtime provider/model discovery with search | [Catalog source](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src/catalog) |
| **Migration** | Guide from Vercel AI SDK | [Migration](https://hilbras.dev/docs/guides/migration/) |
| **Fine-tuning** | Export training data in 6 formats, data splitting, quality validation | [`@hilbras/sdk/fine-tune`](https://github.com/Hilbras/Hilbras-ai-sdk/tree/main/packages/sdk/src/features/fine-tune) |
| **Zero runtime deps** | Pure TypeScript, no transitive dependencies | — |

---

## What's New in v5.0

The v5 line is a security release with one breaking API change.

- **Route helpers require authorization.** `createChatHandler`,
  `createCompletionHandler`, the Astro endpoints, and the Remix actions now throw
  at construction unless an `onRequest` hook is supplied; use
  `allowUnauthenticated: true` only when authentication happens outside the
  helper.
- **Hardening:** fallback candidates pass the same model/pricing admission as
  primary calls, `stream()` enforces the tool policy, SSE scanning is linear,
  caller aborts settle the consumed estimate, ISATAP IPv4 embeddings are
  rejected, realtime WebSockets validate DNS before connecting, and RBAC fails
  closed on unresolved token ceilings, prototype-chain role names, and
  body-supplied provider identities.
- **Anthropic catalog (5.0.1):** catalog-registered Anthropic providers use
  `https://api.anthropic.com/v1`, and non-streaming completions return every
  text block instead of only the first.
- **Provider catalog (5.1.0):** every provider registers under its catalog id and
  is callable by that id; Cohere/Voyage/Hugging Face no longer duplicate the
  version segment; Gemini uses `/v1beta` and `x-goog-api-key`; Azure, Vertex AI
  and local Ollama require (and explain) their per-account host or opt-in.

## What's New in v4.0

The v4 line was a security and correctness release. The version history is in
[CHANGELOG.md](CHANGELOG.md); this is the headline set.

| Version | Headline |
|---|---|
| **4.0.5** | Budget reservations honour `maxTokens` instead of assuming 256 output tokens; `NaN`/`Infinity` token counts can no longer poison the running total |
| **4.0.4** | Environment credentials work on Node 21+ again — the browser guard tested `typeof navigator`, which is truthy on modern Node |
| **4.0.3** | SSE parser caps a single unterminated frame at 1 MiB and frames in linear time; a 64 MB unterminated stream previously exhausted the heap |
| **4.0.2** | SSRF guard closes the 6to4 (`2002::/16`) and Teredo (`2001::/32`) IPv4-embedding bypass; agent schema validation is depth-bounded |
| **4.0.1** | `PinnedDnsTransport` validates resolved addresses at connect time, closing the DNS-rebinding window |
| **4.0.0** | SSRF closes NAT64/SIIT prefixes; unary requests settle budgets against reported usage; `trustClientFields` defaults to `false`; signing defaults to profile `v2` with a WebCrypto `signAsync()` |

Earlier 3.x changes (RBAC enforcement, request signing, middleware correctness)
are documented in [CHANGELOG.md](CHANGELOG.md).

---


## React Hooks

First-class React integration. Zero runtime dependencies beyond React itself.

Two React subpaths, because they are different designs:

| Subpath | Transport | Use when |
|---------|-----------|----------|
| `@hilbras/sdk/react` | `fetch(api)` against your route | **Default.** Credentials stay on your server. |
| `@hilbras/sdk/react-client` | `client.stream()` in the browser | Trusted/internal apps only. A key passed here is bundled into client JS. |

```bash
npm install @hilbras/sdk
```

### useChat — Streaming chat

Provider credentials belong on the server. Construct the client in a server
component (or route handler) and pass it to the client-side provider; do not put
an API key in browser props or a client component.

```tsx fragment
// app/page.tsx (server component) — `Chat` is your own client component,
// shown in the next snippet, so this file is a skeleton rather than a
// standalone program.
import { HilbrasClient } from "@hilbras/sdk";
import { HilbrasProvider } from "@hilbras/sdk/react-client";
import { Chat } from "./chat.js";

export default function Page() {
  const client = new HilbrasClient();
  client.addProviderFromCatalog("openai", "gpt-4o", process.env.OPENAI_API_KEY!);
  return <HilbrasProvider client={client}><Chat /></HilbrasProvider>;
}
```

```tsx
// app/chat.tsx (client component)
import { useChat } from "@hilbras/sdk/react-client";

export function Chat() {
  const { messages, input, setInput, handleSubmit, isLoading, stop } = useChat({
    provider: "openai",
    model: "gpt-4o",
    systemPrompt: "You are a helpful assistant.",
  });

  return (
    <div>
      {messages.map((m) => <div key={m.id}>{m.content}</div>)}
      <form onSubmit={handleSubmit}>
        <input value={input} onChange={(e) => setInput(e.target.value)} disabled={isLoading} />
        <button type="submit" disabled={isLoading}>Send</button>
        {isLoading && <button onClick={stop}>Stop</button>}
      </form>
    </div>
  );
}
```

### useCompletion — Text completion

```tsx
import { useCompletion } from "@hilbras/sdk/react-client";

function AutoComplete() {
  const { completion, prompt, setPrompt, complete, isLoading } = useCompletion({
    provider: "openai",
    model: "gpt-4o",
    systemPrompt: "Complete the following text:",
  });

  return (
    <div>
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <button onClick={() => complete()} disabled={isLoading}>Complete</button>
      {completion && <div>{completion}</div>}
    </div>
  );
}
```

### useCost — Real-time cost tracking

```tsx
import { useCost } from "@hilbras/sdk/react-client";

function CostDisplay() {
  const { snapshot, isBudgetLow } = useCost();

  return (
    <div style={{ color: isBudgetLow ? "red" : "green" }}>
      Cost: ${snapshot.totalCost.toFixed(4)} | Tokens: {snapshot.totalTokens}
      {snapshot.remainingBudget != null && ` | Remaining: $${snapshot.remainingBudget.toFixed(2)}`}
    </div>
  );
}
```

---

## Documentation

The documentation site is built from this monorepo at
[hilbras.dev/docs](https://hilbras.dev/docs/):

- **[Overview](https://hilbras.dev/docs/)** — package map and how the pieces fit
- **[Quickstart](https://hilbras.dev/docs/quickstart/)** — install and first request
- **[Providers](https://hilbras.dev/docs/guides/providers/)** — adapter configuration
  and the endpoints each one targets
- **[Migration](https://hilbras.dev/docs/guides/migration/)** — the v5 breaking change
  (route helpers require authorization) and the Vercel AI SDK bridge

In this repository:

- **[CHANGELOG.md](CHANGELOG.md)** — full version history, including the v3 and v4
  security releases
- **[Repository README](https://github.com/Hilbras/Hilbras-ai-sdk#readme)** — monorepo
  layout, release process, and the console
- `pnpm --filter @hilbras/web dev` — run the docs site locally

The published package ships `dist/` only; the TypeScript declarations in it are
the API reference.

## Subpath imports

The block below lists import statements, not a runnable program — it imports
`useChat` from several framework entries on purpose, so the documentation
example guard skips it.

```typescript fragment
import { HilbrasClient } from "@hilbras/sdk";                   // Full SDK
import { OpenAIAdapter } from "@hilbras/sdk/adapters/openai";   // Single adapter
import type { AIProvider } from "@hilbras/sdk/adapter";         // Provider contract
import { estimateTokens } from "@hilbras/sdk/tokens";           // Token utilities
import { loadConfig } from "@hilbras/sdk/node";                 // Config (node-only)
import { FetchTransport } from "@hilbras/sdk/transport/fetch";  // Transport
import { MiddlewareTransport } from "@hilbras/sdk";             // Middleware wrapper
import { validateBaseUrl } from "@hilbras/sdk";                 // SSRF guard

// v3.0.0+: Plugin system, RBAC, SLA, cost alerts, A/B testing
import type { Plugin } from "@hilbras/sdk";                     // Plugin interface
import { createRBACMiddleware } from "@hilbras/sdk";            // RBAC
import { SLAMonitor } from "@hilbras/sdk";                      // SLA monitoring
import { CostAlertMonitor } from "@hilbras/sdk";                // Cost alerts
import { runABTest } from "@hilbras/sdk";                       // A/B testing

// v4.0.0+: hardened transports, signing, runtime detection, bounded SSE
import { validateResolvedHostname } from "@hilbras/sdk";          // SSRF guard (resolved)
import { PinnedDnsTransport } from "@hilbras/sdk";               // Connect-time DNS pinning
import { RequestSigner } from "@hilbras/sdk/node";               // synchronous signer (node)
import { WebCryptoRequestSigner } from "@hilbras/sdk";          // async signer (edge/browser)
import { hasAmbientEnvironment } from "@hilbras/sdk";            // Runtime detection
import { parseSSEStream, SseFrameTooLargeError } from "@hilbras/sdk"; // Bounded SSE parsing

// React package
import { useChat, useCompletion, useCost, HilbrasProvider } from "@hilbras/sdk/react-client";

// Framework subpaths from the root package
import { useChat } from "@hilbras/sdk/vue";
import { useChat } from "@hilbras/sdk/svelte";
import { useChat } from "@hilbras/sdk/solid";
import { useChat } from "@hilbras/sdk/qwik";
import { createChatHandler } from "@hilbras/sdk/nextjs";
import { createChatEndpoint } from "@hilbras/sdk/astro";
import { createChatAction } from "@hilbras/sdk/remix";
// Route helpers throw at construction unless they receive an `onRequest`
// authorization hook or an explicit `allowUnauthenticated: true`.
import { HilbrasChatService } from "@hilbras/sdk/angular";
import { ToolLoopAgent } from "@hilbras/sdk/agent";
import { evaluate } from "@hilbras/sdk/eval";
import { RAGPipeline } from "@hilbras/sdk/rag";
import { exportTrainingData } from "@hilbras/sdk/fine-tune";
```

## Development

```bash
pnpm install
pnpm build              # Compile every workspace package
pnpm test               # 2,214 SDK tests + console/companion suites
pnpm check              # lint, typecheck, boundaries, secret scan
pnpm typecheck          # TypeScript, including tests
pnpm lint               # oxlint
pnpm bench:overhead     # engine overhead against the p50 budget
```

## License

MIT
