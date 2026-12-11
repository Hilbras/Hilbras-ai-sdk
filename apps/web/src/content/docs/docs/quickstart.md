---
title: Quickstart
description: Install @hilbras/sdk, register a provider from the catalog, and make a first completion, a first stream, and a validated structured-output call.
---

## Install

```bash
npm install @hilbras/sdk
```

There are no runtime dependencies. CI tests Node 22.13 and Node 24; Bun and Deno
work because the root entry has no static `node:` imports.

## Register a provider

`addProviderFromCatalog(providerId, modelId, apiKey)` registers a provider by
its catalog id, and that id is what every later call names.

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();
client.addProviderFromCatalog("openai", "gpt-6-astra", process.env.OPENAI_API_KEY!);
client.addProviderFromCatalog("anthropic", "claude-sonnet-5", process.env.ANTHROPIC_API_KEY!);
```

The model id passed here is the provider's default. Each call can still name a
different model from the same provider.

## First completion

```ts
const answer = await client.complete({
  provider: "openai",
  model: "gpt-6-astra",
  messages: [{ role: "user", content: "Explain CRDTs in two sentences." }],
});
```

`complete()` resolves to a string. Pass `output` to get validated structured data
instead — the engine validates the result and repairs malformed JSON before
returning, rather than throwing on the first bad parse.

## First stream

```ts
for await (const chunk of client.stream({
  provider: "anthropic",
  model: "claude-sonnet-5",
  messages: [{ role: "user", content: "Write a haiku about queues." }],
})) {
  if (chunk.type === "text") process.stdout.write(chunk.text);
}
```

Every chunk is a discriminated union — `text`, `reasoning`, `tool_call`,
`usage`, `finish`, `performance`, `error` — so narrowing on `chunk.type` is
exhaustive.

## Add a budget

```ts
const budgeted = new HilbrasClient({
  budget: {
    sessionBudget: 5,
    perRequestBudget: 0.1,
  },
});
```

Both values are USD. A request reserves its worst-case cost **before** the
provider is called, so a call that would exceed the budget is rejected before
any spend happens. An unpriced model fails closed rather than running free.

## Add an execution policy

```ts
const policy = { preset: "production" } as const;
```

Presets are `production`, `fast`, `cheap`, `maximum` and `balanced`. They set
retry counts, backoff, timeout and circuit-breaker thresholds together, and any
individual field overrides the preset.

## Server-only helpers

`loadConfig`, the file config source and the synchronous `node:crypto` request
signer live in `@hilbras/sdk/node`. The root entry stays edge-safe and provides
`WebCryptoRequestSigner` for runtimes without `node:crypto`.

## Next

- **[Providers](/docs/guides/providers/)** — all 22, and the ones that need an account-specific host.
- **[Core concepts](/docs/guides/concepts/)** — policies, budgets, reservations and routing.
- **[Security](/docs/guides/security/)** — the guardrails that are on by default.
