---
title: API reference
description: The HilbrasClient surface — constructor options, provider registration, every request method with its parameters, and the error classes.
---

## `new HilbrasClient(config?)`

Every field is optional.

| Option | Type | What it does |
|---|---|---|
| `budget` | `BudgetConfig` | `sessionBudget` and `perRequestBudget` in USD. |
| `policy` | `ExecutionPolicy` | Default retries, backoff, timeout, circuit breaker. |
| `middleware` | `Middleware` | Wraps the transport; `composeMiddlewares` to stack. |
| `transport` | `Transport` | Replaces `FetchTransport`; e.g. `PinnedDnsTransport`. |
| `tokenizer` | `Tokenizer` | Per-client token counting, instead of the global registry. |
| `allowInsecureUrls` | `boolean` | Permit `http://` base URLs. |
| `allowPrivateNetwork` | `boolean` | Additionally permit private ranges. |
| `config` | `Partial<SDKConfig>` | Layered config; `rbac`, `allowedTools`, `deniedTools`. |
| `authorization` | object | `resolveUserId`, `resolveRole`, `resolveBudget` for RBAC. |
| `telemetry` | object | `structuredLogger`, `openTelemetry` sinks. |
| `adapterRegistry` | `AdapterRegistry` | Replaces the built-in adapter set. |

## Registration

### `addProviderFromCatalog(providerId, modelId, apiKey, options?)`

Registers a catalog provider and returns its id. `options` is
`CatalogProviderOptions`:

| Option | Use |
|---|---|
| `baseUrl` | Replace the catalog endpoint (Azure resource host, custom proxy). |
| `allowInsecure` | Permit an `http://` endpoint such as local Ollama. |
| `extraHeaders` | Additional headers, e.g. Bedrock SigV4 material. |
| `allowUnknownModel` | Accept an id the catalog does not list (Ollama, Hugging Face). |
| `contextWindow`, `maxOutput`, `capabilities` | Describe an unlisted model. |
| `deployment`, `apiVersion` | Azure routing and API version. |
| `region` | Bedrock region for the templated endpoint. |

### `addProvider(config)`

For anything not in the catalog. Requires `name`, `adapter`, `baseUrl` and
`models`; a missing key is named in the error.

### `removeProvider(name)` · `getProvider(name)` · `listProviders()`

Registry inspection; `removeProvider` also unregisters the provider's
credentials from redaction.

## Requests

### `complete(params)`

Resolves to `string`, or to the validated shape when `output` is given.

| Parameter | Type | Notes |
|---|---|---|
| `provider`, `model` | `string` | Optional if routing flags are set. |
| `messages` | array | `role` and `content`, or content parts. |
| `temperature`, `maxTokens` | number | Forwarded to the adapter. |
| `tools` | `Tool[]` | Checked against tool policy first. |
| `output` | `StructuredOutputConfig<T>` | Schema-driven, with a repair loop. |
| `policy` | `ExecutionPolicy` | Overrides the client default. |
| `task`, `needsVision`, `needsTools`, `needsReasoning`, `needsStructuredOutput` | | Routing inputs when provider/model are omitted. |
| `maxCost`, `budget`, `excludeModels`, `preferredProvider` | | Routing constraints. |
| `signal` | `AbortSignal` | Cancels the request. |

### `stream(params)`

Same parameters as `complete()`, without `output`. Returns
`AsyncGenerator<StreamChunk>`.

### `streamText(params)`

Adds multi-step tool calling: `maxSteps`, `toolExecution`, `onStepFinish`.
Loops until the model stops calling tools or the step cap is reached, and
executes each tool call id at most once.

### `streamObject(params)`

Takes `schema` (a zod validator or raw JSON Schema). Yields partial objects as
they assemble, plus the ordinary stream chunks.

### `embed(params)`

`provider`, `model`, `input` (string or string array), optional `dimensions`.

### `generateImage(params)`

`provider`, `model`, `prompt`; optional `n`, `size`, `quality`, `style`,
`responseFormat`.

### `generateSpeech(params)`

`provider`, `model`, `input`, `voice`; optional `responseFormat`, `speed`.

### `transcribe(params)`

`provider`, `model`, `file` (`File`, `Blob` or `Uint8Array`); optional
`language`, `prompt`, `responseFormat`, `temperature`.

### `rerank(params)`

`provider`, `model`, `query`, `documents`; optional `topN`.

### `generateVideo(params)`

`provider`, `model`, `prompt`; optional `durationSeconds`, `aspectRatio`,
`seed`, `timeoutMs`. Asynchronous: the adapter submits a job and polls until the
clip exists, so `timeoutMs` covers the whole job (default ten minutes). Resolves
to `VideoResult` — a `url` or raw `bytes`, plus `durationSeconds`, `width`,
`height`, `fps` and the provider's `jobId`.

## Cost and lifecycle

- `costReport()` — totals, per-provider and per-phase splits, reserved amount,
  `budgetExceeded`, `remainingBudget`.
- `use(...plugins)` — register plugins.
- `close()` and `[Symbol.asyncDispose]` — release transport resources; the
  client works with `await using`.

## Catalog helpers

Exported from `@hilbras/sdk/catalog`:

- `listProviders()` — every provider id, as a plain `string[]`.
- `getProviderCatalog(id)` — one entry: endpoint, env key, models.
- `getModelsForProvider(id)` — that provider's models.
- `searchModels(query)` — substring match over ids and display names.
- `loadCatalog()` — the whole catalog object.

## Errors

All extend `HilbrasSdkError`.

| Class | Raised when |
|---|---|
| `ConfigurationError` | A provider lacks the capability, or config is invalid. |
| `ProviderNotFoundError` | The id was never registered. |
| `ModelNotFoundError` | The model is not declared by that provider; lists the valid ids. |
| `RequestValidationError` | A required field is missing or the wrong type. |
| `ProviderRequestError` | The provider returned an error response. |
| `StreamError` | The stream broke mid-flight. |
| `CircuitBreakerOpenError` | The breaker is open; not retryable. |
| `ValidationError` | Structured output failed validation after repair. |
| `InvalidFormatError` | A response could not be parsed into the expected shape. |

## Constants

`MAX_SSE_FRAME_BYTES` bounds an SSE frame; `SseFrameTooLargeError` is raised
past it. `DEFAULT_CAPABILITIES` describes what an unlisted model is assumed to
support.
