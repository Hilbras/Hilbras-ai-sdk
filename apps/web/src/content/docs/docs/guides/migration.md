---
title: Migration
description: Move from a pre-4.2 Hilbras release, or from the Vercel AI SDK, including the model ids that changed and the addProviderFromCatalog signature.
---

## From Hilbras 4.x to 5.x

### The root entry is edge-safe

Node-only modules moved to `@hilbras/sdk/node`. The root entry has no static
`node:` imports, so it runs on edge runtimes and in browsers.

```ts fragment
// before
import { loadConfig, RequestSigner } from "@hilbras/sdk";

// after
import { loadConfig } from "@hilbras/sdk/node";
import { WebCryptoRequestSigner } from "@hilbras/sdk";
```

The `fragment` tag tells the documentation guard to skip this block: it
deliberately shows an import that no longer compiles.

`OpenTelemetryExporter` also moved to `@hilbras/sdk/node`.

### Providers are registered by catalog id

`addProvider` with a hand-written base URL still exists for proxies and bespoke
endpoints, but the catalog path is now the default and registers under the
catalog id:

```ts
const client = new HilbrasClient();
const id = client.addProviderFromCatalog("openai", "gpt-6-astra", apiKey);
// id === "openai"
```

Two things changed for callers that worked around earlier bugs:

- The registration key is the **catalog id**, not the provider's display name.
  A client registered as `openai` is addressed as `provider: "openai"`; an
  alias is still accepted because lookup falls back to the catalog label.
- The helper **throws** with a specific message when a provider cannot work
  from catalog values alone — Azure needs a `baseUrl`, Bedrock a `region`,
  Vertex a project, Ollama an explicit `allowInsecure`. Previously it
  registered a provider that failed on the first call instead.

### Model ids moved with the catalog

The catalog is generated from provider data, so ids age. Two common ones that
changed: `claude-sonnet-4-5` is now `claude-sonnet-5`, and `gpt-4.1-mini` is
now one of `gpt-6-astra`, `gpt-5.6-sol`, `gpt-5.6-terra` or `gpt-5.6-luna`.
Ask the catalog rather than the docs:

```ts fragment
import { getModelsForProvider, listProviders, searchModels } from "@hilbras/sdk/catalog";

listProviders();
getModelsForProvider("anthropic").map((m) => m.id);
searchModels("sonnet").map((m) => `${m.provider}/${m.model.id}`);
```

A stale id fails at the first call, not at registration, because the catalog
cannot know what a provider added since it was generated.

### Versioned endpoints are handled for you

`baseUrl` values no longer need to include the API version, and no longer
tolerate a duplicate. The helper appends `/v1` or `/v1beta` only when the base
URL does not already end in a version segment, which is what broke Cohere,
Voyage, ElevenLabs, Deepgram and Hugging Face in earlier releases.

## From the Vercel AI SDK

You do not have to choose. The bridge converts in both directions.

### Use an AI SDK provider inside Hilbras

```ts fragment
import { createAiSdkProvider } from "@hilbras/ai-bridge";
import { openai } from "@ai-sdk/openai";

client.addProvider(createAiSdkProvider(openai("gpt-6-astra")));
```

The wrapped provider gets routing, budgets, retries and the circuit breaker,
because it joins the same execution path.

### Keep `ai` and add Hilbras policies

```ts fragment
import { wrapLanguageModel } from "ai";
import { createHilbrasMiddleware } from "@hilbras/ai-middleware";

const model = wrapLanguageModel({
  model: openai("gpt-6-astra"),
  middleware: createHilbrasMiddleware({ workspaceId, timeoutMs: 30_000 }),
});
```

This is the lower-commitment direction: existing `ai` code keeps working, and
budgets, timeouts and usage reporting apply inside `wrapLanguageModel`.

## From a hand-written fetch wrapper

The parts worth adopting first, in order of how much they save you:

1. **`addProviderFromCatalog`** — endpoint, auth and model metadata come from
   the catalog, so you delete per-provider URL building.
2. **`budget`** — reservations fail closed, which is the part hand-written
   wrappers almost always get wrong.
3. **`policy`** — retries, backoff, timeout and circuit breaking as one object.
4. **The stream chunk union** — your wrapper's ad-hoc events become one
   discriminated type that adapters normalise into.
