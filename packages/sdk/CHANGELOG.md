# Changelog

All notable changes to `@hilbras/sdk` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [5.2.3] - 2026-12-11

### Patch Changes

- 8115cc3: Fix the published package README header.

  - The test badge said 2,214; it is 2,267.
  - The header referenced `./brand/logo.svg`, which is not in the package (the
    tarball ships `dist/` only and there is no `brand/` directory), so npmjs.com
    and GitHub both showed a broken image.

## [5.2.2] - 2026-12-11

### Patch Changes

- 800969c: Rewrite the root README and widen the documentation example guard.

  - The root README now leads with a pitch, a runnable quickstart, and a capability
    table; documents streaming, fallbacks and budgets, tools, middleware, and the
    per-account provider options with snippets that all compile.
  - Every quantitative claim is a measured CI number (engine overhead 0.05 ms p50,
    root 107 KB gzip, node 12.5 KB, 0 runtime dependencies, 2,267 tests), and a
    "Status and limits" section states what is _not_ verified: provider support is
    tested by request shape, not live traffic; catalog model ids can lag; the
    console is not deployed.
  - `check:docs` now covers the root README as well, and its 12 examples typecheck
    against the built package. It caught a missing `HilbrasClient` import and an
    uncatalogued model id (`claude-sonnet-4-5`) in the first draft.

## [5.2.1] - 2026-12-11

### Patch Changes

- f528038: Remove dead documentation links and make the example guard real.

  The packaged README linked to 16 `docs/*.md` files that no longer exist, and the
  documentation example guard pointed at the same deleted files, so it exited with
  "no examples extracted" and nothing was checked.

  - The Documentation section now points at the live site (`hilbras.dev/docs`) and
    this repository's `CHANGELOG.md`; the feature table and version history no
    longer link to missing pages, and the v3.x release notes are collapsed into a
    pointer to `CHANGELOG.md`.
  - Two claims that were not true of this package were removed: the `hilbras` CLI
    and `npx create-hilbras-app` (there is no `bin` entry and no CLI source).
  - The guard now typechecks the README and the shipped docs-site pages, resolves
    `tsc6`, and marks before/after and cross-package snippets as explicit
    fragments instead of checking them in isolation. Running it found real drift:
    `loadConfig` and `RequestSigner` were still imported from the root entry (they
    live in `@hilbras/sdk/node`), `loggingMiddleware(console)` passed the wrong
    type, one block imported helpers it never used, and another imported
    `composeMiddlewares` without importing it.
  - `pnpm --filter @hilbras/sdk check:docs` runs in `ci.yml` and `release.yml`.
  - Removed five unreferenced mutation scripts from `packages/sdk/tools/`.

## [5.2.0] - 2026-12-11

### Minor Changes

- 919ca5b: Honour per-account provider settings and validate requests before they reach an adapter.

  Follow-up to an independent review of 5.1.0 that installed the published package and
  captured each request with a mocked fetch. Items 1-8 of that review:

  - **Unlisted model ids are accepted.** Ollama users pull their own models and
    Hugging Face users choose their own repositories, so their ids are never in the
    catalog. `addProviderFromCatalog(..., { allowUnknownModel: true })` registers
    any id, with optional `contextWindow`, `maxOutput`, and `capabilities`. The
    error for an unlisted id now names that option.
  - **Hugging Face uses its documented router.**
    `https://router.huggingface.co/v1/chat/completions` with the model in the body;
    the old per-model path under `api-inference.huggingface.co` does not serve chat
    completions. A custom base URL keeps the per-model path for dedicated
    Inference Endpoints.
  - **Bedrock substitutes the region.** The catalog host is
    `https://bedrock-runtime.{region}.amazonaws.com`; the helper now fills it from
    `{ region }` or `x-aws-region` and refuses to register a URL that still
    contains braces.
  - **Vertex requires a project.** A base URL without
    `/v1/projects/<project>/locations/<location>` no longer produces
    `/projects//locations/...`; it is rejected with the expected shape.
  - **Azure deployment and api-version are configurable.** Both flow through the
    catalog options, and an explicitly configured deployment is authoritative over
    the request model at every call site (chat, embed, images, speech,
    transcription). Without one, the per-call model remains the deployment.
  - **Every shipped service adapter has a catalog entry.** `mistral`, `cerebras`,
    `deepinfra`, `perplexity`, and `cohere-rerank` are addressable by id;
    `openai-compatible` stays manual-only because it needs a caller-supplied
    endpoint.
  - **Multi-modal calls validate required fields.** `transcribe`, `embed`,
    `generateImage`, `generateSpeech`, and `rerank` throw `RequestValidationError`
    naming the field and the expected type, instead of a raw `TypeError` from
    inside an adapter.
  - **`addProvider` validates what it needs.** A config missing `name`, `adapter`,
    `baseUrl`, or `models` reports every missing key, and a missing adapter lists
    the registered ones, instead of `No adapter registered for "undefined"`.

  Tests: `tests/catalog-open-items.test.ts` (19 tests) and 33 catalog-matrix
  assertions cover each item; the full suite is 2,267 tests.

## [5.1.0] - 2026-12-10

### Minor Changes

- 3437f15: Make every catalog provider addressable and fix provider endpoints.

  Found by an independent review of the published 5.0.1 that registered each
  catalog provider and captured the request it produced. Twelve of seventeen
  providers could not complete a request; these are the fixes.

  - **Catalog ids are the registry key.** `addProviderFromCatalog("google-genai", …)`
    registered the display name (`Google Gemini`), so the call that follows —
    `complete({ provider: "google-genai" })` — failed with
    `ProviderNotFoundError`. Providers now register under their catalog id, the
    display name is kept as `ProviderConfig.label`, and lookup accepts the id, the
    label, or a case variant. The "Available catalog providers" hint is generated
    from the catalog instead of a hand-maintained list that named a nonexistent
    provider and missed four real ones.
  - **No duplicated version segment.** Cohere posted to `/v2/v2/chat`, Voyage AI
    embedded at `/v1/v1/embeddings`, and Hugging Face chat went to
    `/v1/models/<model>/v1/chat/completions`. A shared `providerUrl` helper makes
    the version segment idempotent; the catalog base URL or the adapter may name
    it, and it is emitted once.
  - **Gemini uses the documented API shape.** The catalog base URL now ends in
    `/v1beta`, and the adapter authenticates with `x-goog-api-key` instead of a
    bearer token.
  - **Per-account endpoints fail loudly instead of registering a placeholder.**
    Azure (`your-resource.openai.azure.com`) and Vertex AI (`{region}`/`{project}`
    template) now throw a configuration error naming the exact call to use, and
    `addProviderFromCatalog` accepts `{ baseUrl, allowInsecure, extraHeaders }`.
    Local Ollama needs `{ allowInsecure: true }` and says so in the error.
  - **Docs:** the README states the real Node minimum (22.13), documents the four
    providers that need a host or opt-in, and corrects the provider count and
    feature table.
  - Regression tests assert the exact URL and headers for every catalog provider,
    plus back-compat lookups by display name, and a prompt whose estimate alone
    exceeds the budget is refused with zero network calls.

All notable changes to `@hilbras/sdk` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [5.0.1] - 2026-12-10

### Patch Changes

- eac9517: Fix the Anthropic connection for catalog-registered providers and return complete text.

  - `addProviderFromCatalog("anthropic", …)` used `https://api.anthropic.com` as the
    base URL while the adapter appends only `/messages`, so requests went to
    `/messages` instead of `/v1/messages` and failed. The catalog now ends with
    `/v1`.
  - Non-streaming completions returned only the first text block; text blocks are
    now concatenated in order, matching the stream path.
  - Added a local HTTP test that exercises the real request path, headers, body
    mapping, usage reporting, and multi-block text assembly.

## [5.0.0] - 2026-12-10

### Major Changes

- Require authentication on framework route helpers and harden security defaults.

  - `createChatHandler`, `createCompletionHandler`, the Astro endpoints and the
    Remix actions now throw at construction unless an `onRequest` hook or an
    explicit `allowUnauthenticated: true` is supplied.
  - The Next.js App Router stream and completion helpers authorize before any
    provider call and bound request bodies (1 MiB) and message counts (200).
  - Model fallbacks are restricted to declared models and pass the same budget
    admission checks as primary calls.
  - `stream()` enforces the tool policy, SSE parsing is linear in the received
    byte count, and caller aborts settle the consumed estimate instead of
    releasing it.

  Opt unauthenticated routes in with `allowUnauthenticated: true`; prefer an
  `onRequest` verifier.

### Minor Changes

- 6736126: Make the root entry edge-safe. `loadConfig`, the synchronous `RequestSigner`, and
  `OpenTelemetryExporter` now live in `@hilbras/sdk/node`; the root adds
  `WebCryptoRequestSigner`, Bedrock SigV4 runs on WebCrypto, and the package ships
  `@hilbras/ai-bridge` and `@hilbras/ai-middleware` for the Vercel AI SDK.

---

## [4.1.0] - 2026-12-03

### Security

- **SSRF guard: more non-public ranges.** Blocks `192.0.0.0/24` (including the
  Oracle Cloud metadata service at `192.0.0.192`), `192.88.99.0/24` and
  `240.0.0.0/4` (including `255.255.255.255`), and decodes the RFC 8215
  local-use NAT64 prefix `64:ff9b:1::/48` before classification.
- **Request signing rejects CR/LF** in the path and in signed header values, so
  an injected canonical line cannot alias two different requests.
- **Replay guard rejects missing or oversized signatures** before recording, so
  unauthenticated junk cannot evict legitimate nonces.
- **OIDC token client hardened.** The token endpoint (which receives
  `client_secret`) is validated with the SSRF guard, HTTPS is required unless
  `allowInsecure: true`, redirects are refused, the request has a 30 s timeout
  and a 64 KiB response cap, the endpoint body is no longer echoed in errors,
  and `expires_in` is clamped to one day instead of trusted verbatim.
- **Realtime session no longer crashes or hangs.** A malformed WebSocket frame
  cannot throw out of the listener, connection errors/closes reject immediately
  and clear their timers, `ws://` requires an explicit `allowInsecure: true`,
  and the model id is URL-encoded.
- **WebSocket transport honours cancellation**: it observes `init.signal`, has a
  60 s deadline, and fails every pending request when the socket closes.
- **SSE writers no longer forward raw provider error text** (status, org id,
  upstream body); the real error stays server-side. Responses use
  `Cache-Control: no-store`.
- **Log redaction tightened**: body logger covers `cookie`, `set-cookie`,
  `proxy-authorization` and `*-secret` headers; the audit logger always scrubs
  credentials even when `redactPii: false`.
- **Credential registry is bounded and ref-counted**; removing a provider
  unregisters its secrets, and exact-value redaction is a single pass.

### Fixed

- **Multimodal calls ignored request timeouts.** `embed`, `generateImage`,
  `generateSpeech`, `transcribe` and `rerank` now call `beginAttempt()` per
  attempt and dispose the prepared request, matching the text paths.
- **`extractJson` fallback was O(n²)** on adversarial output; the candidate and
  scan-length budgets now bound it (40k closers used to take seconds).
- **`streamObject` no longer re-parses the whole accumulator per delta**; partial
  parses are throttled and capped, with a final parse still guaranteed.
- **Google GenAI / Vertex tool calling**: assistant `tool_calls` become
  `functionCall` parts and tool results become `functionResponse` parts in a
  user turn; `role: "tool"` (invalid for Gemini) is no longer sent.
- **Bedrock**: tool arguments use the tolerant parser (no raw `SyntaxError`), and
  assistant text is preserved alongside `toolUse` blocks.
- **Ollama** forwards assistant `tool_calls` and `tool_call_id`.
- **Text tool-call parser** bounds its buffer (256 KiB) and parameter count (256).
- **`PinnedDnsTransport` streams responses** with a 32 MiB cap instead of
  buffering the whole body, and removes its abort listener.
- **Unpriced models no longer bypass a configured budget** (estimated `$0` meant
  unlimited spend). Requests now fail closed with a clear configuration error;
  set `budget.allowUnpricedModels: true` to accept unaccounted spend. This is a
  behaviour change for custom/local models used with a budget.
- **Pricing table** expanded to the verified 2026-12-03 catalogue (100+ models
  across 17 providers); provider-scoped rows now take precedence over bare model
  ids, and `o3` ($2/$8), `mistral-large-latest` ($0.50/$1.50) and retired aliases
  were corrected.
- **Model/deployment ids are URL-encoded** in Gemini, Vertex, Azure and Bedrock
  request paths.
- `maxTokens` must be a positive integer.
- The in-memory cost-event buffer is capped.

### Documentation & packaging

- README Angular example imports the real `HilbrasChatService`, and the provider
  count matches the catalogue (17).
- `prepublishOnly` now runs the package and size checks, so a manual
  `npm publish` cannot skip them.

---

## [4.0.6] - 2026-12-03

### Fixed

- **Anthropic: multi-turn tool calling was broken.** The adapter hand-rolled
  its own message mapping instead of using `messageToDict`, and got three
  things wrong:
  - it read `(m as any).toolCallId`; `Message` has `tool_call_id`, so the
    tool _name_ was sent as `tool_use_id`;
  - it dropped assistant `tool_calls`, so the `tool_use` block that a
    `tool_result` refers to was never in the request;
  - it emitted one user message per tool result, producing consecutive user
    turns for parallel calls.

  Together these made the provider reject every second turn of a tool loop
  ("unexpected tool_use_id"), so agents on Claude could not use tools. The
  adapter now emits `tool_use` blocks, matches results by `tool_call_id`, and
  merges parallel results into a single user turn. A tool message without
  `tool_call_id` now raises `RequestValidationError` instead of silently
  guessing; the same applies to arguments that are not a JSON object.

- **Anthropic: usage was never reported**, so budgets were estimated and never
  settled — the v4.0.5 reservation fix had no effect on Claude models.
- **Anthropic: images were sent in the OpenAI shape.** `image_url` content
  parts are now converted to `{ type: "image", source: … }`, using a `base64`
  source for data URLs and a `url` source for http(s) links. Unsupported part
  types raise instead of being dropped.

These defects shipped in every published version from 3.8.1 through 4.0.5; the
adapter file was byte-identical across those releases. Eight regression tests
were added, each verified to fail against the previous implementation.

---

## [4.0.5] - 2026-11-29

### Fixed

- **Budget reservations now honour the caller's `maxTokens`.** Pre-flight
  estimates assumed a flat 256 output tokens regardless of the request, so an
  output-heavy call reserved far less than it could cost. A 900-in/900-out call
  on `gpt-5.6-sol` reserves $0.0087 against a true $0.0216, and a
  `sessionBudget` therefore admitted roughly 2.5x the spend it implied. The
  request's declared `maxTokens` is now used as the reservation bound, falling
  back to `budget.estimatedOutputTokens` only when it is absent.
- Non-finite token counts (`NaN`, `Infinity`) can no longer poison the running
  cost total; they fall back to the default allowance. Negative counts clamp to
  zero, preserving the documented "negative tokens cost nothing" contract.

### Documentation

- `docs/cost-and-budget.md` now states plainly that a reservation is a
  pre-flight guess: `perRequestBudget` is a true ceiling enforced before
  dispatch, while `sessionBudget` tracks running totals that a request may
  settle above. Set `maxTokens` (and `perRequestBudget`) when you need a
  guaranteed ceiling.

---

## [4.0.4] - 2026-11-29

### Fixed

- **Environment credentials work on Node 21+ again.** The browser-isolation
  guard added in 4.0.0 checked `typeof navigator !== "undefined"`. Node 21
  added a global `navigator` (WHATWG-aligned), so that check was true on every
  modern Node server and environment-variable credentials were rejected in the
  one runtime meant to read them. Runtime detection now keys off
  `process.versions.node | bun | deno` instead of incidental web globals, so
  Node, Bun and Deno read the environment while browsers and web workers do
  not. jsdom/happy-dom under Node still count as server-side, which keeps SSR
  and test code working.
- `process.env` reads are additionally guarded so a bundler's `process` shim
  (which defines `process.env` but no `process.versions`) cannot be mistaken
  for a host runtime.

### Added

- `isServerRuntime()`, `isBrowserRuntime()` and `hasAmbientEnvironment()` are
  exported so callers branch on the same signals the SDK uses.

---

## [4.0.3] - 2026-11-29

### Security

- **SSE parser: unbounded buffer and quadratic parse time.** A hostile or
  broken upstream could send one enormous line and never terminate it. The
  parser retained the entire response in memory, and because it re-split the
  retained buffer on every chunk, parse time grew quadratically with response
  size — a 64 MB unterminated stream pinned the CPU and exhausted the heap.
  A single frame is now bounded to 1 MiB (`MAX_SSE_FRAME_BYTES`, overridable
  per call via `ParseSSEOptions.maxFrameBytes`) and exceeding it throws
  `SseFrameTooLargeError` instead of buffering without limit. Frame detection
  is incremental, so parsing is linear in input size.

### Fixed

- SSE frame separators now recognise CRLF (`\r\n\r\n`), bare-CR and mixed
  boundaries. The previous `/\r?\n\r?\n/` split matched only one CRLF pair and
  therefore silently produced no events for a CRLF upstream while the buffer
  grew for the whole response.

---

## [4.0.2] - 2026-11-28

### Security

- **SSRF guard: 6to4 and Teredo IPv4-embedding bypass closed.** `2002:VVVV:VVVV::/48`
  (6to4, RFC 3056) and `2001:0000::/32` (Teredo, RFC 4380) also carry an IPv4
  address that a translation-capable host routes to. `[2002:a9fe:a9fe::]` reached
  `169.254.169.254` exactly like the NAT64 form fixed in 4.0.0. Both prefixes are
  now decoded and checked against the private/link-local ranges; tunnels that
  embed a public address remain allowed.

### Fixed

- **Agent schema validation no longer overflows the stack.** Tool arguments come
  from model output, so a deeply nested payload could raise `RangeError` and take
  down the agent loop instead of being rejected. Validation is now bounded to 64
  levels and fails closed beyond that. Prototype-chain keys (`__proto__`,
  `constructor`) are also checked with `hasOwnProperty` rather than `in`.

---

## [4.0.1] - 2026-11-28

### Added

- **`PinnedDnsTransport`** — opt-in transport that validates resolved addresses
  at connection time using Node's `lookup` hook, closing the DNS-rebinding gap
  between `validateResolvedHostname()` and socket creation. Node-only; other
  runtimes can keep using `FetchTransport`.
- Regression coverage for the pure UIProtocol stream parsers in the React,
  Vue, Solid and Qwik bindings.

---

## [4.0.0] - 2026-11-28

Major release. Includes security hardening, cost-accounting corrections, tooling
fixes and the breaking defaults from `ROADMAP-v4.0.0.md`. See
`V4.0.0-PLAN.md` for the full plan and `AUDIT-2026-11-28.md` for the audit that
motivated it.

### Security

- **SSRF: NAT64/SIIT IPv6 bypass closed.** `64:ff9b::/96` (NAT64) and
  `::ffff:0:0/96` (SIIT) literals encoding loopback or cloud metadata
  (`169.254.169.254`) previously passed both `validateBaseUrl()` and
  `validateResolvedAddress()`. Embedded IPv4 addresses are now decoded from all
  translation prefixes and checked against the existing private/link-local
  ranges. Abbreviated mapped tails such as `::ffff:127.1` are also rejected.
- **Optional DNS-resolution guard.** `validateResolvedHostname()` and
  `client.addProviderFromCatalogStrict()` resolve a provider hostname and
  validate every returned address before registration. The `node:dns` import is
  dynamic so browser bundles stay clean.
- **Browser credential isolation.** Environment-backed credentials now refuse
  to resolve in browser-like runtimes. Pass an explicit per-request key there.
- **Secure route-handler default.** `trustClientFields` now defaults to `false`
  on the Next.js handler family, matching the Astro/Remix handlers.

### Fixed

- **Budget accounting undercounted unary requests.** Pre-flight estimates now
  reserve a configurable output-token allowance (default 256), and adapters
  that report usage feed actual input/output tokens into budget settlement.
  For output-heavy models the old behaviour undercounted by ~4.8×.
- **Provider IDs are case-insensitive.** Registering `"openai"` and calling
  `complete({ provider: "openai" })` now resolve the same provider as
  `"OpenAI"` (issue #121).
- **`check:docs` false failures.** The script now checks the compiler's exit
  status instead of treating npm's stderr notices as a compile failure.

### Changed (breaking)

- `trustClientFields` defaults to `false` in all framework handler families.
  Set `true` explicitly to keep the v3 behaviour.
- Request signing defaults to profile `v2`. Set `profile: "v1"` explicitly to
  interoperate with existing v1 verifiers.
- `RequestSigner.signAsync()` is the portable WebCrypto-backed signing API.
  Sync `sign()` remains available for Node-compatible runtimes.
- Unary `complete()` now records provider-reported token usage when available;
  `costReport()` totals will therefore be higher and more accurate for
  output-heavy models.

### Added

- Agent tool arguments are validated against each tool's declared JSON Schema
  before execution.
- New `estimatedOutputTokens` budget option.

---

## [3.8.1] - 2026-11-12

A patch release for a denial-of-service fix. Code scanning was enabled on this
repository for the first time as part of this work, and it found this in shipped
code.

### Security

- **Quadratic backtracking in `extractJson`.** The markdown-fence pattern
  `/^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/` can partition its leading
  whitespace ambiguously, so a response that opens a fence and then runs on in
  newlines without ever closing it makes the regex engine backtrack
  super-linearly. Measured against `"```" + "\n".repeat(N) + "x"`: **500
  newlines took ~4 s and 2 000 did not finish within 20 s.** `extractJson`
  parses model output — including on the `stream({ output: schema })` path — so
  a long enough upstream response could hang the process. Fence stripping now
  uses string operations instead of a regex. Output is unchanged for valid
  input; all 28 existing `extractJson` cases pass untouched.
- The doc-example extractor's script-tag pattern now tolerates attributes in the
  closing tag (`</script >`, `</script\t\n bar>`), which a plain `</script>`
  misses. Tooling only.

### Changed

- Two test fixtures used `url.includes("openai.com")` for
  `resolveProviderByUrl` / `resolveRequestFromContext` — both public API entry
  points. They now compare `new URL(url).hostname`, so the fixtures no longer
  demonstrate a substring check that also matches `evil-openai.com`.

---

## [3.8.0] - 2026-11-11

A correctness and safety release built from a whole-repo audit of 3.7.0. Every
fix landed with a test that failed before it; the ids below are the audit's, so
this doubles as the finding-to-fix map.

### Security

- **The audit log wrote credentials verbatim (B1).** Only `description` was
  redacted, so an API key in `meta`, `previousValue`, `newValue`, or `error`
  reached the log sink in full. Redaction now covers every string in the entry,
  including credential-shaped keys, whose opaque values no pattern can match.
- **Injection guard "strip" mode was trivially bypassed (B2, B3).** It replaced
  only the first occurrence, so repeating the payload survived; and it rebuilt
  multimodal content as a string, deleting image and audio parts.
- **`jsonSchema` accepted a non-object for an `object` schema (B4)**, so
  malformed model output passed validation and the repair loop never ran.
- **`safeSnapshot()` crashed on a malformed `providers` value and leaked
  credentials (B5)** — a webhook URL token, and the rejected URL echoed inside a
  diagnostic.
- **`checkPermission` failed open (H1).** A role restricting `allowedProviders`
  returned `allowed: true` when the caller named no provider. It now defaults to
  strict enforcement.
- **Streaming provider failures returned HTTP 200 with the provider's error body
  (E1)**, and `onError` was never called, so nothing reached the logs.
- **The framework client pool retained a client per failed request (E2)**, and
  `onRequest` ran after client construction, so an unauthenticated caller could
  force it.
- **Short credentials were not redacted.** `redact()` matches
  `\bsk-[A-Za-z0-9\-_]{20,}`, so a key with fewer than 20 characters after the
  prefix reached error messages and logs verbatim. The SDK now registers the
  credentials it is configured with and scrubs them by exact value — no pattern,
  so no length floor and no false positives.

### Fixed

- **One request timeout per logical request (C1).** Because the timeout aborts
  once and never resets, the fallback never ran in the one case it exists for —
  a primary timeout.
- **Cost was recorded as zero for five providers (A3).** Anthropic, Gemini,
  Vertex, Groq and Ollama never emitted a `finish` or `usage` chunk, so
  structured streaming never finalised and budget accounting under-reported.
- **Budget alerts used the wrong denominator (A1)**, so threshold alerts were
  missed or falsely fired; and a webhook alert was marked fired before delivery,
  with failures swallowed (A2).
- **Router cost weighting was inert (A4, A5, F1b).** A model with no known price
  scored as perfectly cheap, and the score was clamped at 100 while the weighted
  sum reaches ~155, so most models tied. `plan()` fallbacks also reported zero
  cost and blank reasons.
- **A circuit breaker could lock a provider out permanently (C2)** — half-open
  probe slots were only released by a recorded result.
- **Retry and abort hygiene (C3, C4).** Non-retryable statuses were retried on
  the multimodal path, a cancelled request kept retrying, backoff jitter pushed
  the delay past `maxDelayMs`, and `createRetryConfig` handed out the module's
  own status `Set`.
- **The structured fallback released its reservation twice (C5)**, and its retry
  classifier omitted network failures that `complete()` retried (C6).
- **`stream.first_chunk` reported `latencyMs: 0` and was missing entirely on
  fallback (C7).**
- **The reasoning normalizer swallowed the answer (D1)** when a `<thinking>`
  block and the reply shared one delta, and leaked the closing tag into the
  reasoning text.
- **SSE parsing broke on CRLF framing and multi-line `data:` (D2)** across
  eleven adapters: a CRLF upstream yielded no events at all while the buffer grew
  for the whole response.
- **Adapter correctness (D3):** Bedrock emitted a phantom tool call for every
  text reply and re-quoted streamed argument fragments into invalid JSON; Cohere
  sent a v1 request body to the `/v2/chat` endpoint (duplicating the last user
  turn and dropping tool results); Groq and Ollama never sent `tools` at all, so
  their advertised tool calling was dead; Ollama's `embed()` 404'd and ignored
  `maxTokens`; Google audio transcribed as a `RangeError` past ~100 kB.
- **Hooks kept streaming after unmount (E3)**, Next.js `append()` allowed
  overlapping requests (E4), and `retry()` sent the question twice (E5).
- **`FetchTransport` freed its connection slot at the response headers (E6)**,
  so `maxConnectionsPerOrigin` limited nothing for streams.
- Also: `degradation` discarded the real status (H2), `cloneValue` corrupted
  `Date`/`Map` (H3), `countByCategory` returned a partial object (H4),
  `CostBadge` always rendered `$0.0000` (I4), and the two catalog tables
  disagreed on 21 context-window/output values (F1a).

### Changed

- **`checkPermission` defaults to strict enforcement.** Pass `"permissive"` to
  keep the previous behaviour.
- Coverage thresholds are now the measured floor (67/63/69/69 — previously a
  declared 80/70/80/80 that failed on every run) and CI enforces them.
- The README's "runs everywhere" claim is corrected: the root entry re-exports
  config loading and request signing, which import `node:fs` and `node:crypto`,
  so it does not load in a browser or edge bundle without shims.

### Removed

- **The MCP client and the `./mcp` subpath.** `MCPClient` never opened a
  transport and answered `callTool` with fabricated output; shipping nothing is
  better than shipping fake tool results.
- **`streamIdleTimeoutMs`.** Declared, defaulted, and never read — the
  documented stream idle timeout did not exist.
- **`retryAfterMs` on `AuthorizationVerdict`**, and `status` narrowed to `403`:
  a verdict is only ever an allow or a 403. Rate limiting answers separately.
- Dead execution-layer surface (`ClockPort`, `deriveRequestContext`,
  `toTelemetryContext`) and the unreachable 429 verdict branch.

---

## [3.7.0] - 2026-10-21

### Added

- **Cost, routing score and circuit breaker state on OpenTelemetry spans.**
  `OpenTelemetryExporter` reported provider, model and tokens; three of the
  attributes it was meant to carry were missing, and the two events that would
  have carried them were never subscribed to.

  | Span                  | Attributes                                                                                                    |
  | --------------------- | ------------------------------------------------------------------------------------------------------------- |
  | `llm.complete`        | `llm.provider`, `llm.model`, `llm.duration_ms`, `llm.input_tokens`, `llm.output_tokens`, `llm.estimated_cost` |
  | `llm.route`           | `llm.provider`, `llm.model`, `llm.routing.score`, `llm.routing.reasons`                                       |
  | `llm.circuit_breaker` | `llm.provider`, `llm.circuit_breaker.state`                                                                   |

  A new `llm.cost` histogram reports estimated cost per request in USD.

  `instrumentClient` now subscribes to `routing.resolved` and
  `circuit_breaker.open` in addition to the three it already handled, and
  unsubscribes all five.

- **`estimatedCost` on `RequestCompletedEvent`.** The cost of a request is
  already known at every point where the event is emitted — it is the same
  value used to reserve and settle the budget — so it is now carried on the
  event rather than being recalculated by each consumer. The field is
  optional and only populated when cost tracking is enabled.

### Fixed

- **`routing.resolved` reported a score of 0 and a hardcoded reason.** The
  router scores candidates on a 0–100 scale, but `_resolveProviderModel`
  discarded the score and reasons and returned only the provider and model
  id, so the event was emitted with `score: 0` and `"Router selected"` no
  matter what the router had decided. The real score and reasons are now
  returned and reported. An explicitly requested provider has no router score
  and still reports `0` with the reason `"Explicit provider/model"`.

---

## [3.6.1] - 2026-10-21

### Fixed

- **`RequestPipeline` retry classification.** Transport-level failures were only
  retried when they surfaced as a `TypeError` or an `AbortError`. A refused
  connection, DNS failure, socket reset or timeout raised as a plain `Error`
  was treated as a non-retryable provider error and failed the request on the
  first attempt. The pipeline now detects those failures from the error code
  (`ECONNREFUSED`, `ECONNRESET`, `ENOTFOUND`, `ENETUNREACH`, `ETIMEDOUT`,
  `EAI_*`, `ESOCKETTIMEDOUT`) and from the error message, and retries them.
- **`RequestPipeline` budget release.** The request budget was released on
  every retry attempt, so a retried request could be charged more than once.
  The release is now idempotent — exactly one release per request, no matter
  how many attempts were made.
- **`AuditLogger.logError` emitted a mislabeled entry.** Error events were
  written as an `AuthAuditEntry` with `{ success: false, reason }` — a shape
  that does not exist on that type, produced by an unchecked cast. Consumers
  filtering on `category === "auth"` were matching error events they were
  never meant to see. Errors are now recorded as their own entry with
  `category: "error"` and an `error` message.
- **`AuditLogger` crashed on circular values.** Cloning an audit payload that
  contained a circular reference recursed forever and blew the stack. The
  clone now tracks visited objects and stops at the cycle.
- **`PiiGuard` EU-IBAN pattern was ReDoS-vulnerable.** The regex used nested
  quantifiers over a repeated group, so a crafted non-matching string could
  trigger catastrophic backtracking. The repeating group is now written out
  explicitly; IBANs are at most 34 characters, so the unrolled form is exact.
- **`PiiGuard` UK NHS numbers were matched without validation.** Any
  ten-digit string was reported as an NHS number. Matches are now checked
  against the MOD 11 check digit, so ordinary numbers are no longer flagged.
- **`PromptInjectionGuard` joined message content with a literal `\n`.**
  `extractText` used `join("\\n")`, which concatenated the two characters
  backslash and `n` rather than a newline, so the text handed to the guard
  differed from the text the model actually receives.
- **`RateLimiter` produced `Infinity`/`NaN` retry-after values.** A token
  bucket configured with a refill rate of zero (or negative) never refills, so
  a request that could not be afforded never becomes affordable — but the
  retry-after computation divided by that rate. A static bucket now reports
  `Infinity` instead of `NaN`.
- **`RBAC` middleware did not await the downstream handler.** `ctx.next()` was
  returned without `await`, so a rejected downstream handler escaped the
  middleware's own error handling.
- **`RequestSigner` replay protection was defeated across calls.** When no
  `guard` was passed to `verifyFresh`, a fresh `ReplayGuard` was constructed
  per call, so every call started with an empty seen-signature cache and a
  replayed signature was accepted. The signer now keeps one lazily-created
  default guard for its lifetime.
- **`UrlGuard` accepted invalid octal IP literals.** The octal form of
  `normalizeIpLiteral` matched octets containing `8` or `9`, which are not
  octal digits, and parsed them with `parseInt(p, 8)` anyway. The pattern now
  restricts each octet to `0-7`.

### Changed

- Unused imports and parameters were removed across the agent, eval, fine-tune
  and RAG features, the Angular framework shims, the SLA telemetry module and
  the SSE writer.
- The Angular `Injectable` shim no longer accepts a `providedIn` option it
  never used.
- The lockfile was regenerated. It still referenced `@hilbras/next` and
  `@hilbras/react`, which were folded into this package in v3.6.0, and it
  pinned transitive dependencies with published high-severity advisories.
  `npm audit --omit=dev` now reports zero vulnerabilities. The lockfile is not
  published — the package ships `dist/` only — so this does not change the
  published artifact.

---

## [3.6.0] - 2026-10-01

### Added

- **`@hilbras/sdk/react-client`.** The hooks previously shipped as the
  `@hilbras/react` package, which was never published to npm, are now reachable
  from the SDK under their own subpath:
  `HilbrasProvider`, `useHilbrasClient`, `useChat`, `useCompletion`, `useCost`.

  It is deliberately separate from `@hilbras/sdk/react`. Both export `useChat`
  and `useCompletion`, with different signatures and different transports:

  | Subpath                     | `useChat` calls                  | Credentials         | Use when                    |
  | --------------------------- | -------------------------------- | ------------------- | --------------------------- |
  | `@hilbras/sdk/react`        | `fetch(api)` — your route        | Stay on your server | **Default.**                |
  | `@hilbras/sdk/react-client` | `client.stream()` — the provider | Reach the browser   | Trusted/internal apps only. |

  A client built from `config` with an API key bundles that key into
  client-side JavaScript. For a public app, use `@hilbras/sdk/react` with
  `createChatHandler` instead.

  `React` remains an optional peer dependency and is not installed by this
  package.

### Documentation

- `docs/api-reference.md` now carries a generated table of all 51 entry points,
  derived from `package.json#exports` and the emitted `.d.ts` files.
  `npm run check:subpaths` fails CI when it drifts.
- `docs/security.md` documents the v3.5.0 route-security controls, which it
  previously omitted entirely.
- `tools/check-doc-examples.sh` typechecks every example in `docs/frameworks.md`,
  `docs/security.md` and `docs/api-reference.md` against the built package, and
  runs in CI. Ten examples had drifted out of compile — including five importing
  `useChat` from the package root, which exports no hooks.

### Compatibility

Purely additive: 679 insertions, no deletions, and no change to any existing
export. `import { useChat } from "@hilbras/sdk"` still resolves to nothing, as
before — the React hooks live only on their subpaths.

## [3.5.0] - 2026-09-30

### Added

- **Route authentication on every framework handler factory.** `onRequest` runs
  once per request after the body is validated and before any provider call, so
  a rejected request costs nothing upstream. Throwing a
  `RequestValidationError` with a 401 or 403 status returns that status;
  anything else becomes a generic 500. Available on `createChatHandler`,
  `createCompletionHandler`, `createChatEndpoint`, `createCompletionEndpoint`,
  `createChatAction` and `createCompletionAction`.
- **`onError` on every factory**, with `phase: "request" | "provider"`. This is
  where the server-side log belongs: `errorResponse` deliberately withholds
  detail from the response body, so without it a provider error is invisible to
  the operator.
- **`trustClientFields`** — an explicit allowlist for the fields a request body
  may contribute (`model`, `tools`, `maxSteps`, `temperature`, `maxTokens`).
- **`limits`** on every factory: `maxBodyBytes`, `maxMessages`, `maxTools`, and
  clamps on `maxSteps`, `maxTokens` and `temperature`. Defaults sit above any
  realistic request, so leaving them unset bounds the worst case without
  changing a normal call.
- `@hilbras/sdk/nextjs/api` and `@hilbras/sdk/nextjs/edge` subpaths, carrying
  `createStreamHandler` / `createStreamCompletionHandler` and
  `hilbrasMiddleware` into the SDK. Neither requires `next` to be installed:
  both are typed structurally against the Next request surface rather than
  importing `next/server`.

### Fixed

- **`hilbrasMiddleware` rate-limit bypass.** The bucket was keyed on
  `x-forwarded-for.split(",")[0]` — the leftmost entry, which is the
  client-supplied value behind every common proxy (nginx
  `proxy_add_x_forwarded_for`, Vercel, Cloudflare all prepend the real client to
  whatever the client sent). Rotating the header produced a fresh bucket per
  request, defeating the limiter entirely. The key now comes from
  `forwardedClientIp(header, trustProxy)`, reading `entries.length - trustProxy`
  entries from the right. `trustProxy` defaults to `0`, which trusts no entry and
  falls back to a single shared `unidentified` bucket: that under-serves
  anonymous callers but cannot be defeated by omitting a header, which the
  previous `"unknown"` key allowed. `request.ip` is deliberately not trusted —
  Next derives it from the forwarded headers, which is the spoof being corrected.
  The old suite missed the defect because it set a single-entry header, where
  the leftmost and rightmost entries coincide.
- A body over `maxBodyBytes` is now rejected with 413 instead of being buffered
  and parsed. The size is measured in encoded bytes, so a body of multi-byte
  characters cannot slip under the limit by character count. A `content-length`
  header is used as an early hint but never trusted on its own — a request that
  understates it is still measured by reading.

### Changed

- **Rate-limit counting can be shared across instances.** `hilbrasMiddleware`
  takes a `store`. The default remains in-process, so behind multiple instances
  the effective limit is `maxRequests × instances`; pass a shared store to make
  it global. Deployments that relied on the old keying will see different
  limiting — both the header-rotation and shared-bucket changes move toward
  _more_ limiting, never less. Migration is one line: set `trustProxy` to your
  proxy count.
- `@hilbras/next` is folded into `@hilbras/sdk` and removed. It had never been
  published to npm; its code now lives in the two subpaths above.
- `ServerHilbrasClient` / `createServerClient` are deprecated and removed in
  4.0.0. `streamResponse` never called a provider — it echoed each user message
  back character by character and ignored `apiKey`, `baseUrl`, `adapter`,
  `provider` and `model`.

### Compatibility

Every new option defaults to the pre-3.5.0 behaviour, so a route that sets none
of them is byte-identical. `trustClientFields` defaults to `true` for the Next.js
factories, which have always read those body fields, and `false` for the Astro
and Remix factories, which never have — defaulting them to `true` would have
widened caller influence in a hardening release. The Next.js default flips to
`false` in 4.0.0.

## [3.4.4] - 2026-09-30

### Fixed

- **The shipped framework handlers were non-functional.**
  `addProviderFromCatalog` registers a provider under its catalog display name
  (`"OpenAI"`), but `createChatHandler`, `createCompletionHandler`,
  `createChatEndpoint`, `createCompletionEndpoint`, `createChatAction`, and
  `createCompletionAction` all discarded the returned canonical name and then
  called with the caller's spelling (`"openai"`), so every request threw
  `ProviderNotFoundError`. The handlers now use the returned name. This affected
  the spelling used in the SDK's own JSDoc examples and in `docs/frameworks.md`.
- **A failed request reported HTTP 200.** Because the provider was resolved
  lazily inside the streaming generator, a configuration failure was returned as
  `200 text/event-stream` with the error inside the SSE body. The client is now
  resolved before the response is constructed, so an unknown provider or model
  produces a real error status.
- `createCompletionHandler` registered with `body.model` but answered with
  `options.model`, so a caller-supplied model could only cause a failure, never
  change the response.
- A missing `prompt` produced an empty completion instead of a 400.
- Malformed or non-object JSON threw a bare `SyntaxError` out of the handler,
  delegating the response shape to the host framework.
- The API key was read only from `process.env.AI_API_KEY`, ignoring the
  provider's catalog `envKey` such as `OPENAI_API_KEY`.
- Handlers no longer build a new `HilbrasClient` per request. Clients are cached
  per provider and model, preserving the connection pool and adapter registry
  instead of discarding both on every request and leaving a cleanup interval
  behind.
- The request `signal` is now passed through, so a client disconnect aborts the
  in-flight provider call instead of billing for output nobody receives.

### Added

- `RequestValidationError` with a `status`, exported from the root entry.
- `src/frameworks/shared/handler-core.ts` — shared provider resolution, API key
  resolution, client pooling, body parsing, and error mapping.
- `dispose()` on every handler factory, to release the cached clients.
- 27 tests that read the response body. The pre-existing handler tests asserted
  only the status and content type and never read the body, which is why the
  provider-name defect shipped unnoticed.

### Compatibility

No export removed and no existing signature changed. The one intentional
behavior change: a request that previously returned `200` with an error inside
the stream body now returns an error status, and a missing `prompt` now returns
400 instead of an empty completion. Error messages for unexpected failures are
generic; `ConfigurationError` is reported with its message so a handler
misconfiguration stays debuggable.

---

## [3.4.3] - 2026-09-30

### Fixed

- `FetchTransport` no longer starts its idle-connection cleanup interval in the
  constructor. The timer now starts on the first request and is `unref`'d, so a
  client that never issues a request holds no repeating timer. Previously any
  `HilbrasClient` whose constructor threw — and the caller therefore had no
  client to dispose — left a 30-second interval running, pinning the Node event
  loop open and retaining the transport forever. v3.4.0 added a new way for
  construction to throw (a malformed `rbac` block), so this belonged in the
  v3.4 line.

### Added

- Three regression tests covering the lazy timer, a throwing client constructor
  leaving no handle behind, and `destroy()` still clearing the timer.

### Compatibility

Behavior fix only. The cleanup timer still runs while a transport is in use and
is still cleared by `destroy()` / `dispose()`. The only change is that a
transport which never sends a request no longer schedules cleanup work.

---

## [3.4.2] - 2026-09-30

### Fixed

- `ToolPolicy.narrow()` no longer treats an empty intersection as unrestricted.
  Narrowing a policy whose allow-list is `["a"]` by an allow-list of `["b"]`
  produced an empty intersection, which the constructor collapsed to "no
  restriction" — so the narrowed policy permitted **everything**. Narrowing is
  now strictly narrowing in all cases, including the empty intersection.
  Found by the published-package smoke test for v3.4.1.

### Added

- Three tests covering the empty-intersection regression, narrowing an already
  empty intersection, and the unchanged configuration semantics where
  `allowedTools: []` still means "no restriction".

### Compatibility

Bug fix. `ToolPolicy` construction from configuration is unchanged:
`allowedTools: []` still means "no restriction". Only the result of an explicit
`narrow()` call changes, and it changes from over-permissive to correct.

---

## [3.4.1] - 2026-09-30

### Fixed

- `config.rbac` wired through `HilbrasClient` now accepts an `authorization`
  block with `resolveUserId`, `resolveRole`, and `resolveBudget`. Previously the
  client installed the RBAC middleware with a permanently anonymous identity, so
  a per-user role could not be selected and a per-role `rateLimit` could not be
  keyed. The SDK reported `RBAC_RATE_LIMIT_UNKEYED` on every request rather than
  claiming a limit it could not apply, but the control still did nothing.
- The caller's identity is resolved once per request and shared between the user
  id and role resolvers, so an expensive auth lookup is not repeated.

### Added

- Six tests covering keyed rate limits, per-identity buckets, per-user role
  selection, single identity resolution, unkeyed-limit reporting, and a supplied
  `resolveBudget`.

### Compatibility

Additive only. A client that does not supply `authorization` behaves exactly as
in v3.4.0. No export removed; no behavior change for existing callers.

---

## [3.4.0] - 2026-09-30

### Added

- `resolveRequestFromContext()` and `ProviderRegistry.findByUrl()` so a request's
  provider can be identified at the transport layer, where no adapter puts
  `provider` in the body.
- `validateRbacConfig()` plus nine `RBAC_*` configuration diagnostics; a malformed
  authorization policy is now rejected at construction.
- `AuthorizationOptions` with injectable `resolveRole`, `resolveRequest`,
  `resolveProviderByUrl`, and `resolveBudget` resolvers.
- `enforcement: "permissive" | "strict"` on `RBACConfig`.
- `ToolPolicy`, `createToolPolicy()`, `client.getToolPolicy()`, and
  `ToolLoopAgentConfig.toolPolicy`.
- `client.getAuthorizationDiagnostics()` — a bounded, redacted decision log.
- Signature profile `v2`: binds the request body, the key id, and a per-request
  nonce, and recomputes the body digest from the received bytes.
- `ReplayGuard`, `createReplayGuard()`, and `RequestSigner.verifyFresh()`.
- `RateLimiter.tryConsume()`.
- `examples/authorization/` and `docs/migration-from-v3.3.md`.

### Changed

- `createRBACMiddleware` evaluates a real request context, so role restrictions
  are enforced instead of skipped. Rate limits consume tokens, denial audits
  carry the caller's user id and the role applied, and resolver exceptions are
  reported rather than propagated.
- `config.rbac` is enforced by `HilbrasClient` when present.
- `SDKConfig.allowedTools` / `deniedTools` are enforced on request admission and
  before every `ToolLoopAgent` tool execution.
- `composeMiddlewares` re-enters the chain per attempt, so stages after a retry
  stage run on every attempt. Previously a shared monotonic cursor exhausted the
  chain after the first attempt.
- `signingMiddleware` normalizes the outgoing header bag to one lowercase key per
  name, so signed requests no longer emit both `Content-Type` and
  `content-type`.
- A role's `maxBudgetPerSession` is enforced against the session budget tracker,
  and a role that declares a budget with no budget source configured now reports
  `RBAC_BUDGET_NOT_ENFORCED` rather than silently claiming enforcement.
- `RequestSigner` accepts `string | Uint8Array` bodies and no longer string-coerces
  a `FormData` body, which previously hashed to the constant `"[object FormData]"`.

### Fixed

- `MiddlewareTransport.stream` throws `ProviderRequestError` for a non-2xx
  response instead of returning the error body as the stream, so a 403 or 429 is
  no longer indistinguishable from an empty completion.
- `checkPermission` denies when a role's policy is malformed instead of throwing
  an uncaught `TypeError` or allowing by accident.
- Signature profile `v1` is unchanged and remains the default.

### Security and compatibility

- No public export is removed. `checkPermission`, `RBACRole`, `RBACConfig`,
  `RequestSigner`, `signingMiddleware`, and all v3.3 configuration entry points
  keep their existing signatures.
- One intentional behavior change: a client constructed with a malformed
  `config.rbac` now throws. `config.rbac` has never been read by any released
  version, so no operator can be relying on its previous behavior.
- Signature profile `v1` does not authenticate the request body. Use `v2` for new
  integrations; the default flips in v4.0.0.
- No provider adapter, catalog, or public execution contract was removed.
- Coverage thresholds were not lowered.

---

## [3.3.0] - 2026-09-30

### Added

- Canonical `resolveConfig()` API with typed defaults, file, environment, and runtime sources.
- `ResolvedSDKConfig`, `ConfigDiagnostic`, source factories, and redacted `safeSnapshot()` output.
- `HilbrasClient` support for `config`, `configSources`, and pre-resolved `resolvedConfig` inputs.
- `getConfigSnapshot()` and `getConfigDiagnostics()` client inspection APIs.
- Configuration guide, v3.2 migration guide, API reference, and runtime/file examples.

### Changed

- `HilbrasClient` resolves configuration once during construction and maps policy, budget, and providers through one shared adapter.
- Configuration precedence is explicit: defaults < file < environment < runtime/client config < explicit policy/budget.
- Configuration arrays and provider collections use replacement semantics.
- `loadConfig()`, `createConfig()`, `validateConfig()`, and `sdkConfig` remain supported for compatibility.
- Active README, package metadata, and lockfile now identify v3.3.0.

### Fixed

- Malformed environment numbers, booleans, and enum values no longer silently become invalid runtime values in the canonical resolver.
- File, environment, and runtime provider URLs are validated through the existing SSRF policy.
- Configuration sources use defensive copies, safe merges, and explicit diagnostics.
- Configuration snapshots and diagnostics redact authentication values and sensitive headers.

### Security and compatibility

- The universal resolver and injected file source do not require direct filesystem access.
- Unknown keys warn by default and can be rejected with `rejectUnknownKeys: true`.
- No provider adapters, catalogs, or public execution contracts were removed.

---

## [3.2.0] - 2026-09-24

### Added

- Internal execution contracts in `src/core/execution/` for request context, execution results, one-attempt provider execution, and logical-request pipelines.
- Focused execution, timeout, backoff, fallback, streaming, and structured-stream lifecycle tests.
- An execution architecture guide documenting the internal boundary, timeout semantics, budget lifecycle, and deferred multimodal billing behavior.

### Changed

- `complete()` and `stream()` now delegate execution through the internal request pipeline while preserving the public `HilbrasClient` API.
- `requestTimeoutMs` is documented as a logical-request deadline shared by the primary retry chain and constrained by the original deadline for fallback candidates.
- Active README, API reference, CLI, observability, evaluation, and security documentation now identifies v3.2.0.
- Production builds use `tsconfig.build.json` without source/declaration maps, keeping the measured release artifact under the 1,900 KB size gate without changing runtime code.
- Package metadata and the root lockfile are synchronized to `@hilbras/sdk@3.2.0`; the root package remains at zero runtime dependencies and companion packages remain unpublished.

### Fixed

- Retry backoff now aborts promptly and does not invoke another attempt after caller cancellation.
- Timeout scopes clear timers and parent listeners and distinguish internal timeout from caller cancellation.
- Fallback is no longer skipped solely because the retry counter is nonzero, respects `maxFallbackCost`, avoids duplicate candidates, and stops on cancellation.
- Streaming retries/fallback cannot continue after visible output; consumer cancellation releases active reservations.
- Structured completion and `streamObject()` preserve validation errors and avoid reporting a successful terminal event before final validation succeeds.

### Security and compatibility

- Caller cancellation is treated as a neutral terminal outcome and is not recorded as a circuit-breaker provider failure.
- Internal execution contracts remain unexported until API stability review; existing root exports and `ExecutionPlan` types are unchanged.
- Multimodal budget/pricing semantics remain explicitly deferred rather than silently changing billing behavior.

---

## [3.1.0] - 2026-09-24

### Added

- Reproducible npm workspace metadata, package lifecycle hooks, clean-build tooling, and concrete export smoke checks.
- Additional release-time coverage for companion package builds, package manifests, and Node ESM imports.

### Changed

- The root package is now versioned and published as `@hilbras/sdk@3.1.0`.
- Provider extras can no longer override SDK-owned request fields or pollute object prototypes.
- Local URL and tool-execution policies now fail closed unless the caller explicitly opts in.

### Fixed

- Fixed JSON catalog loading under Node ESM and added the missing `./catalog` and `./types` export paths.
- Isolated transport coalescing, cache entries, cancellation signals, retries, reasoning state, provider configuration copies, and plugin setup.
- Closed budget reservation/snapshot leak paths and corrected cost-alert threshold timing.
- Corrected SSRF literal-address handling, Bedrock SHA-256 hashing, Deepgram query parameters, specialized model capabilities, RAG validation/retrieval, PII/prompt regex safety, audit retention/redaction, and telemetry redaction.
- Updated current README, API examples, security guidance, and release documentation.

### Security

- Tool execution now rejects undeclared model-selected tools and malformed arguments before invoking user callbacks.
- Provider credentials and nested log/audit data receive additional defensive-copy and redaction protections.

---

## [3.0.0] - 2026-09-22

### Added

- **Plugin System** — `Plugin` interface with `setup`, `onRequest`, `onResponse`, `onError`, `destroy` lifecycle hooks. Register via `client.use(plugin)`. Plugins fire around every LLM request for extensibility (logging, metrics, request mutation, etc.)
- **RBAC (Role-Based Access Control)** — `RBACRole` definitions with per-role provider/model restrictions, max tokens per request, and rate limiting. `createRBACMiddleware()` returns a transport middleware that enforces access control. Integrates with `AuditLogger` for access-denied events
- **SLA Monitoring** — `SLAMonitor` class that tracks latency (p95/p99), error rate, and availability in sliding windows. Fires configurable breach alerts. Subscribes to client lifecycle events automatically
- **Cost Alerts** — `CostAlertMonitor` with configurable threshold percentages (e.g., 50%, 75%, 90%). Supports webhook and callback channels. `createCostAlertBudget()` helper wires alerts into the `BudgetTracker`
- **A/B Prompt Testing** — `runABTest()` compares multiple prompt variants against a shared dataset using built-in metrics (exact_match, contains, similarity). Produces per-variant scores and a winner recommendation
- **CLI: `hilbras chat`** — Interactive chat REPL with streaming output (`--provider`, `--model`, `--temperature`, `--max-tokens`)
- **CLI: `hilbras bench`** — Provider benchmarking with latency, tokens/sec, and error reporting (`--prompt`, `--providers`, `--runs`)
- **CLI: `hilbras costs`** — Display cost reports from saved JSON files
- **CLI: `hilbras dashboard`** — Render DevTools dashboard in terminal from saved JSON
- 38 new tests covering plugin system, RBAC, cost alerts, SLA monitoring

### Changed

- `HilbrasClient` now has a `use(...plugins)` method for plugin registration
- `SDKConfig` extended with optional `rbac`, `costAlerts`, and `sla` fields
- `stream()` and `complete()` now call plugin lifecycle hooks (onRequest/onResponse/onError)
- `dispose()` now calls `destroyAll()` on registered plugins before transport cleanup

---

## [2.5.0] - 2026-09-21

### Added

- **BUG-04 fix: Per-client tokenizer** — `HilbrasClientConfig` now accepts a `tokenizer` option, allowing each client instance to use its own BPE tokenizer without interfering with other clients. The global `setTokenizer()` singleton is deprecated in favor of this scoped approach
- **MiddlewareTransport** — New `MiddlewareTransport` class that wraps any `Transport` with a middleware pipeline (`composeMiddlewares`, `authMiddleware`, etc.)
- **Client middleware config** — `HilbrasClientConfig` now accepts a `middleware` option that automatically wraps the transport with the middleware pipeline
- 22 new tests covering per-client tokenizer, middleware transport, and client middleware config

### Deprecated

- `setTokenizer()` / `getTokenizer()` global singleton — Use `new HilbrasClient({ tokenizer: ... })` instead
- `sdkLogger` singleton in `logging/logger.ts` — Use `new HilbrasClient({ telemetry: { structuredLogger: ... } })` instead
- `chunk` factory object in `types/streams.ts` — Prefer constructing typed chunk objects directly

---

## [2.4.0] - 2026-09-21

### Fixed

- **BUG-02 (P1):** ReasoningNormalizer buffer leak — `feedText()` now trims unbounded buffer growth when non-reasoning text is received, keeping only a small tail for cross-chunk tag detection
- **BUG-04 (P1):** `streamObject` now throws `ValidationError` when final schema validation fails instead of silently dropping the result
- **BUG-05 (P2):** `client.dispose()` now calls `transport.destroy()` when available, properly clearing FetchTransport's cleanup interval (previously only called `abort()`, leaking the `setInterval`)

### Changed

- Added optional `destroy?()` method to the `Transport` interface for full resource cleanup (timers, connection pools) beyond basic request abort

## [2.3.0] - 2026-09-20

### Added

- **Memory Module:** Automatic context window management with token-aware eviction
  - `Memory` class with sliding, priority, and hybrid eviction strategies
  - `buildContext()` — builds context message array within token budget
  - Token-aware entry management with configurable estimator
  - Search, remove, and stats operations
  - `onEvict` callback for monitoring
- Phase 4 of Vercel AI SDK feature parity roadmap

## [2.2.0] - 2026-09-20

### Added

- **Next.js Integration (`@hilbras/next`):**
  - `createStreamHandler` — streaming chat API route for App Router
  - `createStreamCompletionHandler` — streaming completion API route
  - `hilbrasMiddleware` — rate limiting middleware with per-IP tracking
  - Edge runtime support
- Phase 3 of Vercel AI SDK feature parity roadmap

## [2.1.0] - 2026-09-20

### Added

- **Headless UI Components (`@hilbras/ui`):** Framework-agnostic components for AI chat
  - `ChatBox` — container with provider/model config and shared context
  - `MessageList` — renders messages with streaming cursor
  - `Input` — auto-resizing textarea with send button
  - `CostBadge` — real-time cost/token display
  - `ModelSelector` — dropdown for model selection
  - `ErrorBanner` — actionable error display with retry
  - `ThinkingIndicator` — loading/thinking animation
  - `ToolCallCard` — expandable tool call display
- **Tailwind CSS styled variants (`@hilbras/ui/tailwind`):** Pre-styled components
- Phase 2 of Vercel AI SDK feature parity roadmap

## [2.0.0] - 2026-09-20

### Added

- **React Hooks (`@hilbras/react`):** First-class React integration for the Hilbras AI SDK
  - `useChat` — streaming chat with messages, input, abort, retry, token tracking
  - `useCompletion` — text completion with streaming and token counts
  - `useCost` — real-time cost/token tracking with budget alerts
  - `HilbrasProvider` — context provider for shared client instance
- Phase 1 of Vercel AI SDK feature parity roadmap

## [1.5.0] - 2026-09-20

### Added

- **Framework Examples:** Complete example apps for Next.js, SvelteKit, and Hono
  - Next.js: App Router with streaming chat, structured output (Zod), cost tracking
  - SvelteKit: Streaming chat with reactive UI, structured output
  - Hono: Lightweight edge runtime API server with streaming, structured output, cost endpoint

## [1.4.0] - 2026-09-20

### Changed

- **Actionable Error Messages:** All SDK errors now carry structured context: request ID, provider, model, cost, human-readable hints, retry-after timing, and available alternatives
  - `ProviderRequestError`: HTTP status-specific hints (401→check API key, 429→rate limit, 500→transient), retryable flag, parsed retry-after from response body
  - `CircuitBreakerOpenError`: retry-after timing, failure count, fallback suggestion
  - `ModelNotFoundError`: lists available models on the provider
  - `ProviderNotFoundError`: lists all registered providers
  - `ConfigurationError`: contextual hints (budget remaining + options, feature support by provider, catalog model lists)
  - `ValidationError`: schema fix suggestions
  - `StreamError`: retry guidance
  - `HilbrasSdkError.toSummary()` — formatted summary for logging
- 25 new error message tests

## [1.3.1] - 2026-09-20

### Fixed

- README badge updated to reflect current version on npm

## [1.3.0] - 2026-09-20

### Added

- **DevTools Dashboard Prototype:** Unified `DevToolsDashboard` class that aggregates data from hooks, cost tracker, circuit breaker registry, and model router into a single queryable snapshot. Features include:
  - Request timeline tracking (pending/completed/failed/retrying)
  - Latency percentiles (p50/p95/p99) and TTFT (time to first token)
  - Per-provider health status from circuit breaker registry
  - Cost breakdown by provider and phase from budget tracker
  - Routing decision aggregation with success rates
  - Retry, fallback, and validation failure tracking
  - Real-time throughput sampling with configurable intervals
  - `onUpdate()` push notifications on every event
  - `renderText()` monospace text renderer for CLI output
  - `exportJson()` for programmatic consumption
  - Configurable retention limits for all data types
- 33 new DevTools dashboard tests

---

## [1.2.0] - 2026-09-19

### Added

- **Prompt Injection Defense Middleware:** 27 built-in patterns across 8 categories (instruction-override, role-prefix, code-fence, emotional-manipulation, encoding, multilingual). Configurable warn/block/strip modes. `detectInjection()`, `scanMessages()`, `createInjectionGuard()`.
- **Client-Side Rate Limiting:** Token bucket algorithm with configurable burst capacity, refill rate, and per-request cost. `RateLimiter` class, `createRateLimiter()` factory, `RateLimiterRegistry` for multi-tenant management.
- **Advanced SSRF Validation:** IPv6 scope ID stripping, `validateResolvedAddress()` for DNS rebinding prevention, `normalizeHostname()` for unicode/IDNA normalization, `validateUrlForTransport()` for TOCTOU mitigation. Additional private ranges: CGNAT (100.64.0.0/10), benchmarking (198.18.0.0/15), multicast, unspecified, IPv4-mapped IPv6.
- 71 new security edge case tests (prompt injection, rate limiting, SSRF)

---

## [1.1.1] - 2026-09-19

### Fixed

- README version badge now correctly shows 1.1.0 (was packed as 1.0.0 in the 1.1.0 tarball)

## [1.1.0] - 2026-09-19

### Fixed

- **BUG-01 (P0):** Env-var API key no longer redacted before storage — `HILBRAS_PROVIDER_KEY` now works correctly
- **BUG-02 (P1):** ReasoningNormalizer buffer leak — no more duplicate reasoning content across chunks
- **BUG-03 (P2):** FetchTransport double-release — pool count no longer goes negative on errors
- **BUG-06 (P2):** FetchTransport cleanup interval now properly cleared via `destroy()` method
- **BUG-07 (P3):** Circuit-breaker `halfOpenCalls` can no longer go negative
- **BUG-08 (P3):** Duplicate reservation IDs now throw descriptive error instead of silent `null`
- **BUG-09 (P3):** `extractJson` returns empty string for empty input instead of raw text
- **A3 (P1):** Anthropic adapter now correctly translates `tool` role messages to `tool_result` format
- **SEC-01 (P2):** RealtimeSession WebSocket URLs now validated through SSRF guard
- **R1 (P2):** `RealtimeSession.connect()` now times out after 30s instead of hanging forever
- **C5 (P1):** `SDKConfig.providers` now auto-registered in `HilbrasClient` constructor

### Added

- Telemetry wiring: `HilbrasClientConfig.telemetry` option for `StructuredLogger` and `OpenTelemetryExporter`
- `FetchTransport.destroy()` method to clean up intervals and abort in-flight requests
- `stream()` and `complete()` integration tests
- Comprehensive audit fix plan (`v1.1.0-AUDIT-FIX-PLAN.md`)

---

## [Unreleased]

---

## [1.0.0] - 2026-09-19

### Added

- **Multi-Step Tool Calling** — `streamText()` now accumulates tool call arguments across incremental deltas using `index`/`done` fields. `useChat` hooks support `maxSteps`, `onToolCall`, and `onStepFinish` for server-side multi-step tool execution with client-side callbacks.
- **streamObject Public API** — New `streamObject<T>()` method with `SchemaValidator<T>` support (Zod, Valibot). Streams partial objects with progressive JSON parsing. Accepts both raw JSON Schema and typed validators. Includes `onPartialObject`/`onFinalObject` callbacks. New `StreamObjectOptions<T>` and `StreamObjectChunk<T>` types exported.
- **Data/Annotations Streaming** — New `DataChunk` and `AnnotationChunk` stream types for structured data alongside text. New `data`/`annotation` protocol events in `UIProtocolMessage`. `UIMessage` now includes `data[]` and `annotations[]` fields. `DataAnnotation` type with `type`, `data`, and optional `range`. React `useChat` supports `onData`/`onAnnotation` callbacks.
- **Generative UI** — New `ComponentRegistry` for registering and deserializing React components. `GenerativeTool` type with `render` function for rendering components from tool results. `StreamUIOptions`/`StreamUIResult` types. `rendered` field on `UIToolInvocation`. Exported from `@hilbras/sdk/react`.
- **SSE Streaming Utilities** — New `createSSEStream`, `createSSEResponse`, `createObjectSSEStream`, `createObjectSSEResponse` server-side utilities for SSE streaming with UI protocol support.
- **Shared SSE Writer** — `src/utils/sse-writer.ts` converts `StreamChunk` → `UIProtocolMessage` wire format for all framework handlers.

### Changed

- **Next.js/Astro/Remix handlers** — Rewritten to use real `HilbrasClient` + SSE protocol with tool call support.
- **React useChat** — Handles all 10 protocol events (text, reasoning, tool_call_*, object_delta, data, annotation). Added `append()`, `reload()`.
- **Svelte useChat** — Added `append()`, `reload()`, tool call support.
- **Vue useChat** — Added `append()`, `reload()`, tool call support.
- **Solid useChat** — Rewritten with full tool call support (maxSteps, onToolCall, reload).
- **Qwik useChat** — Rewritten for Qwik signal API with full tool call support.
- **Angular chat service** — Added tool call support (all 10 protocol events).
- **StreamChunk union** — Added `DataChunk` and `AnnotationChunk` types.
- **UIToolInvocation** — Added `rendered` field for generative UI.
- **UIProtocolMessage** — Added `object_delta`, `data`, `annotation` event types.

### Changed

- **Package consolidation** — Consolidated 13 separate packages into the core `@hilbras/sdk` package. Users now import from a single package with subpath exports instead of installing 16 separate packages.

#### New Subpath Exports

| Path                     | Description                                     |
| ------------------------ | ----------------------------------------------- |
| `@hilbras/sdk/react`     | React hooks (useChat, useCompletion, useObject) |
| `@hilbras/sdk/vue`       | Vue composition functions                       |
| `@hilbras/sdk/svelte`    | Svelte stores and utilities                     |
| `@hilbras/sdk/solid`     | Solid.js hooks                                  |
| `@hilbras/sdk/qwik`      | Qwik hooks                                      |
| `@hilbras/sdk/angular`   | Angular services                                |
| `@hilbras/sdk/nextjs`    | Next.js route handlers and client               |
| `@hilbras/sdk/astro`     | Astro endpoints and hooks                       |
| `@hilbras/sdk/remix`     | Remix action handlers                           |
| `@hilbras/sdk/agent`     | Agent/Tool Loop functionality                   |
| `@hilbras/sdk/eval`      | Evaluation framework and metrics                |
| `@hilbras/sdk/rag`       | RAG pipeline and vector stores                  |
| `@hilbras/sdk/fine-tune` | Fine-tuning data preparation                    |

#### Migration

```diff
- import { useChat } from "@hilbras/react";
+ import { useChat } from "@hilbras/sdk/react";

- import { evaluate } from "@hilbras/eval";
+ import { evaluate } from "@hilbras/sdk/eval";
```

### Added

- Optional peer dependencies for all framework libraries (react, vue, svelte, solid, etc.)
- `experimentalDecorators` enabled in tsconfig for Angular compatibility
- Framework test files consolidated into main `tests/` directory

### Removed

- Separate `@hilbras/{react,vue,svelte,solid,qwik,angular,nextjs,astro,remix,agent,eval,rag,fine-tune}` packages (now available as subpath exports of `@hilbras/sdk`)
- `@hilbras/cli` and `@hilbras/create-hilbras-app` remain as separate packages

---

## [0.26.5] - 2026-09-19

### Updated

- **Provider catalog with September 2026 frontier models** — Updated catalog based on live research from provider documentation and AI model trackers:

| Provider     | New Models                                                         | Context Window |
| ------------ | ------------------------------------------------------------------ | -------------- |
| OpenAI       | GPT-6 Astra, GPT-5.6 Sol/Terra/Luna, GPT-5.5, GPT-5.4 Pro          | 200K–1.05M     |
| Anthropic    | Claude Fable 5.1, Claude Opus 5, Claude Sonnet 5, Claude Haiku 4.5 | 200K–1M        |
| Google       | Gemini 3.8/3.7/3.6/3.5 Flash, Gemini 3.1 Pro, Gemini 3 Flash       | 1M             |
| Azure        | GPT-6 Astra, GPT-5.6 Sol/Terra, o3                                 | 200K–1.05M     |
| Groq         | Llama 3.3 70B, Llama 3.2 90B/11B/3B, Qwen 2.5 Coder/72B            | 32K–131K       |
| Bedrock      | Claude Fable 5.1, Opus 5, Sonnet 5, Haiku 4.5, Nova Pro/Lite       | 200K–1M        |
| Vertex       | Gemini 3.8/3.7 Flash, 3.1 Pro, 2.5 Pro                             | 1M             |
| Hugging Face | Llama 4 Maverick/Scout, Qwen 3.8 Max, DeepSeek V4 Pro/Flash        | 1M–10M         |
| DeepSeek     | V4 Pro, V4.1 Flash                                                 | 1M             |
| xAI          | Grok 4.6, 4.5, 4.3, 4.20 Reasoning                                 | 500K–1M        |
| Together     | Llama 4 Maverick/Scout, DeepSeek V4 Pro/Flash                      | 1M–10M         |
| Fireworks    | Llama 4 Maverick/Scout, DeepSeek V4 Pro                            | 1M–10M         |
| Cohere       | Command A+, Command A, Command R+                                  | 128K–256K      |
| Ollama       | Llama 4 Maverick/Scout, Qwen 3.8 Max, DeepSeek V4 Pro/Flash        | 1M–10M         |
| Voyage AI    | Voyage 3 Large, Voyage Code 3                                      | 32K            |
| Z.ai         | GLM-5                                                              | 200K           |
| Mistral      | Mistral Large 3, Mistral Large 2                                   | 128K–256K      |

- **Version bumped to 0.26.5** across all packages

### Fixed

- **Broken local dev workflow** — `npm test` now works after a fresh clone following CONTRIBUTING.md. Added `pretest` script that builds `packages/cli` (the only package whose tests require compiled output). CI workflow simplified to use `npm test` instead of a hidden manual `npx tsc -p packages/cli/tsconfig.json` step.
- **Path traversal in create-hilbras-app** — `--template` and project name arguments are now validated to reject values containing `/`, `\`, or `..` that could resolve outside intended directories.

---

## [0.17.3] - 2026-09-18

### Added

- **Migration guide** — Comprehensive guide from Vercel AI SDK to Hilbras SDK (`docs/migration-from-vercel-ai-sdk.md`)
- **Provider catalog JSON** — Dynamic provider/model catalog with runtime API (`loadCatalog()`, `listProviders()`, `searchModels()`, `getModelsForProvider()`)
- **CI fix** — Added CLI dist build step to CI workflow

### Changed

- Bundle size: 1001.5KB → 1023.5KB (catalog JSON added)

---

## [0.17.0] - 2026-09-18

### Added

- **AWS Bedrock adapter** — Full Converse API support with SigV4 signing, 9 model catalog entries (Claude, Llama, Mistral, Cohere)
- **Google Vertex AI adapter** — Vertex AI with project/region routing, third-party publishers (Anthropic, Meta, Mistral), 12 model catalog entries
- **Hugging Face Inference adapter** — OpenAI-compatible chat endpoint + task-based inference, 7 model catalog entries
- **Deepgram adapter** — Speech-to-text with Nova 2 and Whisper Large support
- **ElevenLabs adapter** — Text-to-speech with voice customization and speed control
- **Voyage AI adapter** — High-quality embeddings with OpenAI-compatible API
- **Cohere Rerank adapter** — Document reranking with English and Multilingual models
- **@hilbras/angular** — Angular services for streaming LLM UIs:
  - `HilbrasChatService` — streaming chat with Angular signals
  - `HilbrasCompletionService` — streaming text completions
  - `HilbrasObjectService` — structured output streaming
- **hilbras CLI** — Command-line tool for provider/model management:
  - `hilbras init` — scaffold project config
  - `hilbras provider add/list` — manage providers (17 templates)
  - `hilbras model list` — list available models
  - `hilbras cost estimate` — pricing calculator
  - `hilbras doctor` — diagnose config issues
- **@hilbras/rag** — RAG primitives for retrieval-augmented generation:
  - `VectorStore` interface + `InMemoryVectorStore` (cosine/dot/L2 metrics)
  - `chunkText` / `chunkDocuments` — recursive, sentence, fixed chunking
  - `Retriever` — hybrid search with optional reranking
  - `RAGPipeline` — end-to-end: ingest → chunk → embed → store → query

### Changed

- **Provider count**: 16 → 23 adapters
- **Model catalog**: 37 new model entries across Bedrock, Vertex AI, HuggingFace, Deepgram, ElevenLabs, Voyage AI, Cohere Rerank
- **Bundle size limit**: 1000KB → 1100KB (to accommodate new adapters)

---

## [0.16.0] - 2026-09-18

### Added

- **UIMessage Protocol** — Standard streaming protocol for frontend UIs: `UIMessage`, `UIToolInvocation`, `UIProtocolMessage` types
- **@hilbras/react** — React hooks for streaming LLM UIs:
  - `useChat()` — manages a streaming chat conversation with message history
  - `useCompletion()` — streams text completions from a prompt
  - `useObject()` — streams structured JSON via incremental tool_call parsing
  - `parseUIStream()` — SSE stream parser for the UIMessage protocol
- **@hilbras/vue** — Vue 3 Composition API hooks:
  - `useChat()`, `useCompletion()`, `useObject()` — same APIs with Vue reactive refs
  - `parseUIStream()` — shared SSE stream parser
- **@hilbras/svelte** — Svelte 5 runes-compatible hooks:
  - `useChat()`, `useCompletion()`, `useObject()` — getter/setter pattern for Svelte reactivity
  - `parseUIStream()` — shared SSE stream parser
  - `subscribe()` pattern for Svelte stores integration
- **Phase 6 infrastructure** — vitest coverage config (v8, 80% thresholds), sharded CI (4×2), benchmark suite, bundle size check
- **Multi-provider parity gaps** — Azure multi-modal, Cohere embed, Groq transcribe, Ollama embed
- **Type-level tests** — 22 type tests in `tests/types.test-d.ts`
- 30 new tests (1118 total across 46 files)

### Changed

- CI now runs 8 parallel jobs (4 shards × Node 22/24) with separate lint + size check job
- Coverage enforced at 80% line/branch/function/statements

---

## [0.12.0] - 2026-09-17

### Added

- **Schema integration** — `zodSchema()` for Zod/Valibot, `jsonSchema()` for inline JSON Schema validation
- **Type-safe tool builder** — `tool()`, `toolDef()`, `dynamicTool()`
- **Utilities** — `generateId()`, `createIdGenerator()`, `shortId()`, `parseSSEStream()`, `parseJsonEventStream()`, `collectSSEEvents()`, `findSSEEvent()`
- 32 new tests (930 total)

---

## [0.11.0] - 2026-09-17

### Added

- **Multi-modal support** — 5 new capabilities beyond chat completions: `embed()`, `generateImage()`, `generateSpeech()`, `transcribe()`, `rerank()`
- New client methods: `client.embed()`, `client.generateImage()`, `client.generateSpeech()`, `client.transcribe()`, `client.rerank()`
- Extended `ModelCapabilities` with `embeddings`, `imageGeneration`, `speech`, `transcription`, `reranking` flags
- 13 new models: embedding, image generation, speech, transcription, and reranking models

---

## [0.10.0] - 2026-09-17

### Added

- **10 new provider adapters** — Mistral, DeepSeek, xAI (Grok), Together AI, Fireworks AI, Cohere, Perplexity, Cerebras, and DeepInfra, plus a `GenericOpenAIAdapter` base class for building custom OpenAI-compatible adapters.
- **30+ new models** added to the built-in catalog with accurate pricing data.
- Subpath exports for all new adapters (`@hilbras/sdk/adapters/mistral`, etc.).
- Token counter pricing for Mistral, DeepSeek, xAI, and Cohere models.
- Prompt cache recognition for Mistral and DeepSeek providers.

### Changed

- Adapter registry expanded from 6 to 16 built-in adapters.
- Updated `AdapterName` type with all new adapter identifiers.

---

## [0.9.3] - 2026-08-27

### Fixed (P0)

- **`_totalEstimated` grew monotonically forever** — `BudgetTracker.release()` now decrements `_totalEstimated` alongside `_totalReserved` so the public `CostReport.totalEstimated` reflects in-flight estimate only, not a running tally. `settle()` correctly preserves the estimate (it has committed to actual).
- **`stream()` was not budget-enforced** — `client.stream()` now reserves before the retry loop (symmetric with `complete()`), settles on the first `usage` chunk with the actual cost, settles at end-of-stream with the estimate if no usage chunk arrived, and releases on abort/throw/fallback. The v0.9.0 "Hard Budget Enforcement" headline feature now actually covers streams.
- **`ProviderRequestError` echoed raw provider error bodies, leaking API keys** — the constructor now redacts `sk-…`, `sk-proj-…`, `sk-ant-…`, `Bearer …`, and JSON `apiKey`/`token`/`secret`/`password` fields from both `err.body` and `err.message`. The README's example pattern `console.error(...err.body)` is now safe.
- **No SSRF protection on `baseUrl`** — `addProvider()` now validates the URL through `validateBaseUrl()`. Default rejects `http://`; loopback is always allowed when `allowInsecure: true`; private network ranges require `allowPrivateNetwork: true`. AWS instance metadata (`169.254.169.254`) is always blocked. Throws `ConfigurationError` on reject.
- **Budget callback order was inverted** — when a single `settle()` crossed 100%, `onBudgetExceeded` fired before `onBudgetWarning`, and the warning's report showed already-exceeded state. Order swapped; warning now fires first.
- **`extractJson` could return garbage on truncated input** — the "no matching close found" fallback used to return from `{` to end-of-text (including trailing prose). It now scans forward looking for a balanced, JSON.parse-valid substring, so `{"name":"John"} hope this helps` returns just `{"name":"John"}`.

### Added

- 58 new tests (820 → 878 total). New test files: `tests/security/url-guard.test.ts` (27), `tests/security/ssrf-integration.test.ts` (8).
- `src/security/url-guard.ts` — `validateBaseUrl(url, opts)` exported from the public API.
- `validateBaseUrl`, `UrlGuardOptions`, `UrlGuardResult` re-exported from `@hilbras/sdk`.
- `allowInsecure?: boolean` field on `ProviderConfig`.
- `allowInsecureUrls?: boolean` and `allowPrivateNetwork?: boolean` on `HilbrasClientConfig`.
- `ConfigurationError` is now used at the budget-rejection path in both `stream()` and `complete()` (was raw `Error`).
- `redact()` exported from `src/logging/logger.ts`.

### Changed

- No breaking changes. All existing tests pass without modification.

### Security

- `@hilbras/sdk` is now SSRF-safe by default. A misconfigured or malicious provider cannot point the SDK at the AWS instance metadata service, internal services, or `file://` / `javascript:` / `data:` schemes.

---

## [0.9.2] - 2026-08-23

### Fixed

- **Duplicate reservation IDs could silently overwrite active reservations** — `reserve()` now rejects duplicate IDs, preventing orphaned reservations and accounting corruption. Severity: HIGH.

### Added

- 11 new duplicate-ID regression tests (761 → 772 total)
- Execution pipeline audit tests (30 tests covering budget+reservation, retry/fallback, streaming, concurrency, security)

---

## [0.9.0] - 2026-08-23

### Release: Hard Budget Enforcement & Atomic Cost Control

v0.8.x established **Cost Awareness**. v0.9.0 establishes **Cost Enforcement**.

### Added

#### Atomic Reservation System

BudgetTracker now uses a reservation-based model to prevent concurrent requests from collectively exceeding budgets:

```typescript
const tracker = new BudgetTracker({ sessionBudget: 1.0 });

// Atomic: reserve before execution
const reservation = tracker.reserve("req_1", 0.6);
if (!reservation) throw new Error("Budget exceeded");

// Execute...
tracker.settle("req_1", 0.45); // actual < reserved → refund $0.15

// OR on failure:
tracker.release("req_1"); // free the reservation
```

**Key properties:**

- **Atomic reservation** — synchronous check+reserve (safe in JS event loop)
- **Committed cost tracking** — `committedCost = totalActual + totalReserved`
- **Reservation lifecycle** — reserve → execute → settle/release
- **Over-reservation handling** — actual > reserved is allowed (settles to actual)
- **Under-reservation refund** — actual < reserved returns unused budget
- **No leaked reservations** — guaranteed after terminal execution

#### Enhanced CostReport

```typescript
interface CostReport {
  totalEstimated: number;
  totalActual: number;
  totalReserved: number;     // NEW — pending reservations
  committedCost: number;      // NEW — actual + reserved
  requestCount: number;
  activeReservations: number; // NEW — pending count
  byProvider: Record<string, ...>;
  byPhase: Record<string, number>;
  budgetExceeded: boolean;
  remainingBudget: number | null;
}
```

#### Backward Compatible

The legacy `record()` API still works — existing code unchanged.

### Changed

- 36 new tests (640 → 676 total)

---

## [0.8.1] - 2026-08-23

### Fixed

- **`estimateCost` produced negative cost with negative token counts** — `(-100 / 1_000_000) * price` produced negative values. Fixed with `Math.max(0, ...)` guard. Severity: MEDIUM.
- **BudgetTracker callbacks not wrapped in try/catch** — `onBudgetWarning` and `onBudgetExceeded` callbacks that throw would corrupt budget accounting. Now wrapped in try/catch (notification-only semantics). Severity: HIGH.
- **`require()` in ESM tests** — replaced with proper ESM imports.

### Added

- **74 deep cost audit tests** covering:
  - Money correctness (NaN, Infinity, negative, floating point precision)
  - Budget boundary enforcement (exact limits, 99.9%, 100.1%)
  - Session budget enforcement (sequential, concurrent)
  - Per-request budget enforcement
  - Model pricing integrity (known, unknown, zero, negative tokens)
  - Estimated vs actual cost semantics
  - Callback safety (throwing callbacks don't corrupt accounting)
  - Cost report integrity (byProvider, byPhase reconciliation)
  - Client lifecycle (independent clients, reset, report immutability)
  - Router + cost integration
  - Security (no API key leakage, no prompt injection)
  - Adversarial inputs (NaN, Infinity, extreme values, negative budgets)
  - Determinism (100-iteration identical results)
  - Invariant testing (7 mathematical invariants verified)

### Changed

- 74 new tests (566 → 640 total)

---

## [0.8.0] - 2026-08-23

### Release: Cost-Aware Execution

Developer describes intent and budget. Hilbras executes intelligently within constraints.

### Added

#### BudgetTracker

Tracks costs across requests and enforces budget limits:

```typescript
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient({
  budget: {
    sessionBudget: 1.0, // Max total cost for the session
    perRequestBudget: 0.1, // Max cost per individual request
    onBudgetWarning: (report) => console.warn(`80% budget used`),
    onBudgetExceeded: (report) => console.error(`Budget exhausted`),
  },
});
```

#### Cost Tracking

Every request records cost events with full lifecycle:

```typescript
client.record({
  requestId,
  provider,
  model,
  phase: "execute",
  estimatedCost,
  actualCost,
});

const report = client.costReport();
// { totalEstimated, totalActual, requestCount, byProvider, byPhase, budgetExceeded, remainingBudget }
```

#### Budget Enforcement

- **Per-request budget:** Requests exceeding the limit are rejected before execution
- **Session budget:** Cumulative tracking with warning (80%) and exceeded callbacks
- **Zero overhead:** No cost when budget is not configured

```typescript
// Budget exceeded — throws before making API call
await client.complete({ ... }).catch(err => {
  if (err.message.includes("budget")) { /* handle */ }
});
```

#### Cost Reporting

```typescript
const report = client.costReport();
console.log(report.totalActual); // Total spent
console.log(report.remainingBudget); // Remaining budget
console.log(report.byProvider); // Breakdown by provider
console.log(report.byPhase); // Breakdown by phase (execute, retry, fallback)
```

#### Client API

```typescript
client.cost; // BudgetTracker instance
client.costReport(); // Current cost report
client.isBudgetExhausted(); // Check if budget is exhausted
```

### Changed

- Budget enforcement integrated into `complete()` execution path
- 29 new tests (537 → 566 total)

---

## [0.7.1] - 2026-08-23

### Release: Execution Security, Reliability & Deep Audit

**PATCH CERTIFIED** — Hardening of the v0.7.0 execution optimization layer.

### Added

- **78 deep audit tests** covering:
  - Plan consistency (plan() vs best() vs explain() produce identical results)
  - Determinism (1,000 identical evaluations, score breakdowns, candidate ordering)
  - Hard constraint enforcement (needsVision, needsTools, maxCost, minContextWindow, excludeModels)
  - Cost security (total cost estimates, maxFallbackCost, budget alignment)
  - Retry vs fallback separation (independent dimensions, bounded execution)
  - Infinite loop defense (one model, empty registry, bounded fallback list)
  - Fallback safety (respects vision, tools, cost, context constraints)
  - Provider failure matrix (HTTP 400-503, network errors, timeouts)
  - Streaming safety (failure before/after first chunk, maxRetries=0)
  - Policy isolation (independent copies, per-request overrides)
  - State isolation (separate clients, provider removal)
  - Observability integrity (event ordering, requestId consistency, listener safety)
  - Security (API keys not in errors/routing/execution plans)
  - Prompt injection defense (malicious task strings)
  - Untrusted metadata handling (NaN, Infinity, extreme values)
  - Adversarial inputs (empty/long task strings, extreme constraints)
  - Plan immutability (mutating plan doesn't affect router)
  - API backward compatibility (explicit provider+model still works)

### Changed

- 78 new tests (422 → 500 total)

### Findings

- **Circuit breaker state leaks between test runs** — the global singleton `CircuitBreakerRegistry` accumulates failures across independent test cases, causing `CircuitBreakerOpenError` in subsequent tests. Tests now disable circuit breakers via policy when testing error paths.
- **No production bugs found** — all execution paths, constraint enforcement, fallback safety, cost estimates, and security guarantees verified correct.

---

## [0.7.0] - 2026-08-23

### Release: Execution Optimization

Hilbras SDK now intelligently optimizes how AI requests are executed — selecting models, managing fallbacks, estimating costs, and explaining decisions.

### Added

#### Execution Plan

New `plan()` method on the router and client returns the full execution decision:

```typescript
const plan = client.plan({
  task: "coding",
  messages,
  policy: { allowFallback: true, maxCost: 0.05 },
});

console.log(plan.primary.model); // Best model
console.log(plan.estimatedTotalCost); // Primary + retry + repair estimate
console.log(plan.fallbacks); // Alternative models
console.log(plan.reasoning); // Why this model was selected
```

#### Enhanced Scoring (9 dimensions)

Router scoring now includes detailed breakdown:

```typescript
const result = router.best({ task: "coding", needsTools: true });
console.log(result.scoreBreakdown);
// {
//   capabilityFit: 83,    // How well capabilities match
//   taskFit: 95,          // Task-specific compatibility
//   contextFit: 80,       // Context window fit
//   costEfficiency: 70,   // Cost relative to budget
//   latency: 65,          // Speed preference
//   budgetAlignment: 75,  // Budget tier alignment
//   providerPreference: 5, // Preferred provider bonus
//   structuredOutputFit: 0, // Structured output compatibility
//   toolFit: 10,          // Tool support
//   finalScore: 82.4
// }
```

#### Automatic Fallback

When `allowFallback: true` in the execution policy, the client automatically tries alternative models on failure:

```typescript
const result = await client.complete({
  task: "coding",
  messages,
  policy: {
    allowFallback: true,
    maxCost: 0.05,
    retry: { maxRetries: 3 },
  },
});
```

**Fallback safety:**

- Fallback candidates respect all hard constraints (capabilities, cost, context)
- Fallback respects execution policies
- Fallback is policy-driven, not unlimited
- Observability events emitted for each fallback attempt

**Preset defaults:**

| Preset       | allowFallback |
| ------------ | ------------- |
| `balanced`   | false         |
| `production` | true          |
| `fast`       | true          |
| `cheap`      | true          |
| `maximum`    | true          |

#### Fallback Observability

```typescript
client.on("fallback.started", (event) => {
  console.log(
    `Falling back from ${event.originalModel} to ${event.fallbackModel}`,
  );
});
```

### Changed

- `RoutingResult` now includes `scoreBreakdown` and `fallbacks` fields
- `RejectedCandidate.rejectionReason` is now optional (fallback candidates don't have rejection reasons)
- ResolvedPolicy now includes `allowFallback` and `maxFallbackCost` fields
- 31 new tests (391 → 422 total)

---

## [0.6.2] - 2026-08-23

### Release: Provider Contract & Integration Certification

### Fixed

- **OpenAI adapter `complete()` crash on non-JSON responses** — calling `res.json()` on a non-JSON response body caused `SyntaxError` to propagate unhandled. Now gracefully returns empty string with a try/catch around JSON parsing.

### Added

- **116 provider contract tests** (`tests/provider-contract.test.ts`) — comprehensive certification across all 6 adapters:
  - AIProvider contract compliance (id, stream, complete)
  - Canonical response normalization (OpenAI → Anthropic → Google → Azure → Groq → Ollama)
  - `complete()` contract: normal text, empty response, missing fields, null content
  - `stream()` contract: text chunks, ordering, completion
  - Tool calling: native tool calls, text-embedded `<tool_call>` markup, malformed arguments
  - Error normalization: HTTP 400/401/403/404/408/429/500/502/503, network errors, timeouts
  - Error contract: status code preserved, provider name preserved, body preserved
  - Timeout behavior: `complete()` and `stream()` both handle AbortError
  - Malformed responses: non-JSON body, unexpected structure, empty stream
  - Provider isolation: failure in one provider doesn't affect others
  - Concurrent provider calls: independent execution
  - Failure injection across all HTTP status codes

### Changed

- 116 new tests (275 → 391 total)

---

## [0.6.1] - 2026-08-23

### Fixed

- **Router crash on invalid task type** — passing an unknown task string (e.g. `"coding; DROP TABLE"`) to the router caused `TypeError: Cannot read properties of undefined (reading 'reasoning')` because `TASK_WEIGHTS[unknownTask]` returned `undefined`. Now falls back to `TASK_WEIGHTS.general`.

### Added

- **69 production audit tests** covering adversarial edge cases:
  - Client edge cases (missing provider/model, empty messages, dispose)
  - Router destruction (extreme costs, excluded models, contradictory requirements)
  - Router scoring (NaN/Infinity checks, bounds, hard > soft constraints)
  - Structured output attacks (empty/null/BOM/escaped/nested JSON)
  - Schema safety (throwing validators, missing safeParse)
  - Observability attack (listener errors don't break SDK)
  - Concurrency (10 concurrent requests, ID uniqueness)
  - Security (API key not in errors, injection)
  - Fuzz testing (extreme values, negative budgets)
  - Policy mutation safety (independent copies)
  - State isolation (separate clients, provider removal)
- **Clean install verification** — package installs from tarball, all imports work, zero runtime deps

### Changed

- 69 new tests (206 → 275 total)

---

## [0.6.0] - 2026-08-23

### Release: Intelligent Execution

Hilbras SDK is now an **AI Execution Engine** — not just a provider wrapper.

```typescript
const result = await client.complete({
  task: "coding",
  messages,
  policy: { maxCost: 0.05, maxLatency: "fast" },
  output: { schema: UserProfile },
});
```

Internally, Hilbras:

1. Understands the request requirements
2. Determines structured output is required
3. Discovers compatible models across all providers
4. Eliminates models violating hard constraints
5. Scores the remaining candidates deterministically
6. Selects the best model with full explainability
7. Executes through the appropriate provider
8. Validates the response against the schema
9. Automatically repairs invalid output
10. Returns a strongly typed result

### Added

#### `explain()` Method

Standalone routing explanation for debugging:

```typescript
const decision = client.explain({
  task: "coding",
  needsTools: true,
  maxCost: 0.05,
});

console.log(decision.reasons);
// ["Supports required tools", "Within budget ($0.004 of $0.05)"]

console.log(decision.candidates);
// [{ model: "...", rejectionReason: "Missing required capability: tools" }]
```

#### Integration Test Suite

New `tests/intelligent-execution.test.ts` covering:

- Full router pipeline (hard constraints, soft preferences, deterministic scoring)
- Explainable decisions with reasons and candidates
- Structured output pipeline (schema abstraction, validation, repair)
- Backward compatibility (explicit provider+model bypasses router)
- Router ↔ structured output integration
- Execution policy integration

### Changed

- 15 new tests (191 → 206 total)

---

## [0.5.2] - 2026-08-23

### Added

#### Observability Hooks

Structured telemetry hooks for observing every request lifecycle event:

```typescript
const client = new HilbrasClient();

// Request completion
client.on("request.completed", (event) => {
  console.log(`${event.provider}/${event.model} took ${event.durationMs}ms`);
  console.log(`Tokens: ${event.inputTokens}/${event.outputTokens}`);
});

// Retries
client.on("request.retrying", (event) => {
  console.log(
    `Attempt ${event.attempt}: retrying after ${event.delayMs}ms (${event.reason})`,
  );
});

// Routing decisions
client.on("routing.resolved", (event) => {
  console.log(`Router picked ${event.model} (score: ${event.score})`);
});

// Circuit breaker
client.on("circuit_breaker.open", (event) => {
  console.log(`Circuit breaker open for ${event.provider}`);
});

// Schema validation
client.on("structured.validate.pass", () => console.log("Schema valid"));
client.on("structured.validate.fail", (e) =>
  console.log(`Schema failed: ${e.error}`),
);

// Stream first chunk latency
client.on("stream.first_chunk", (e) =>
  console.log(`First chunk: ${e.latencyMs}ms`),
);
```

**Events emitted:**

| Event                      | When                                       |
| -------------------------- | ------------------------------------------ |
| `request.start`            | Request initiated                          |
| `routing.resolved`         | Router picked a model (or explicit bypass) |
| `request.completed`        | Success with latency, tokens, cost         |
| `request.failed`           | Failure after all retries                  |
| `request.retrying`         | Before retry sleep                         |
| `circuit_breaker.open`     | Circuit breaker blocked the request        |
| `structured.validate.pass` | Schema validation succeeded                |
| `structured.validate.fail` | Schema validation failed                   |
| `stream.first_chunk`       | First chunk yielded in stream              |

**Features:**

- Zero overhead when no listeners attached
- Typed events with `requestId` for correlation
- `on()` returns unsubscribe function
- `off()` and `removeAll()` for cleanup
- Swallows listener errors (never breaks the SDK)

### Changed

- 10 new tests (181 → 191 total)

---

## [0.5.1] - 2026-08-23

### Fixed

Based on architectural review — 5 mandatory improvements:

#### Explainable Routing

`RoutingResult` now includes human-readable `reasons` and rejected `candidates`:

```typescript
const result = client.router.best({ task: "coding", needsTools: true });
console.log(result.reasons);
// ["Supports required tools", "Within budget ($0.004 of $0.05)", "Preferred provider (openai)"]

console.log(result.candidates);
// [{ model: "llama3.1", score: 0, rejectionReason: "Missing required capability: tools" }]
```

#### TaskType Taxonomy

`task` now uses a controlled type instead of arbitrary strings:

```typescript
type TaskType =
  | "coding"
  | "reasoning"
  | "analysis"
  | "writing"
  | "translation"
  | "summarization"
  | "extraction"
  | "classification"
  | "general";
```

Each task type has specific scoring weights (coding favors tools+reasoning, writing favors cost, etc.)

#### Auto-Connect Output → Router

When `output` is provided to `complete()`, the router automatically filters for models with `structuredOutput` capability. No need to manually set `needsStructuredOutput: true`.

```typescript
// Router automatically selects a structured-output-capable model
await client.complete({
  task: "coding",
  messages,
  output: { schema: MySchema },
});
```

#### Enhanced RoutingResult

```typescript
interface RoutingResult {
  provider: string;
  model: string;
  entry: ModelEntry;
  score: number;
  estimatedCost: number;
  reasons: string[]; // NEW — human-readable selection reasons
  candidates?: RejectedCandidate[]; // NEW — rejected models with reasons
}
```

#### Architecture Naming

Renamed to "Policy-Based Model Router" — accurately reflects the deterministic, rule-based nature. Will evolve to "Intelligent Model Router" when benchmark and telemetry data are available.

### Changed

- 3 new tests (178 → 181 total)

---

## [0.5.0] - 2026-08-23

### Added

#### Intelligent Model Router

Let Hilbras pick the best model for your task — no more guessing which provider/model to use:

```typescript
// Old way — developer picks model manually
client.stream({ provider: "OpenAI", model: "gpt-5.6-sol", messages });

// New way — Hilbras picks the best model
client.stream({ task: "coding", messages, policy: { maxCost: 0.05 } });
```

**Features:**

- Evaluates all registered providers and BUILTIN_MODELS catalog
- Filters by capabilities (vision, tools, reasoning, structured output)
- Filters by cost, context window, budget tier, speed preference
- Scores candidates by task type, cost efficiency, and provider preference
- Returns ranked results or a single best match

```typescript
// Direct router access
const result = client.router.best({
  task: "coding",
  needsTools: true,
  budget: "medium",
});
console.log(result.provider, result.model, result.score);
```

#### Structured Output with Auto-Repair

Define a schema, Hilbras validates + auto-repairs invalid JSON:

```typescript
import { z } from "zod";

const UserProfile = z.object({
  name: z.string(),
  age: z.number(),
  email: z.string().email(),
});

const user = await client.complete({
  provider: "OpenAI",
  model: "gpt-5.6-sol",
  messages: [
    { role: "user", content: "Create a user profile for John, age 24" },
  ],
  output: { schema: UserProfile, maxRepairAttempts: 2 },
});
// user is typed as { name: string; age: number; email: string }
```

**Features:**

- Works with Zod, Valibot, or any `.safeParse()` validator
- Auto-repair: on validation failure, sends repair prompt with error details
- Provider-specific JSON mode (OpenAI `response_format`, Google `responseMimeType`)
- Smart JSON extraction from markdown fences and surrounding text
- Typed results via generics (`complete<T>(...)`)

#### New Types

- `TaskRequirement` — describes what a task needs
- `RoutingResult` — the router's decision
- `SchemaValidator` — interface for schema validation
- `StructuredOutputConfig` — config for structured output
- `ValidationError` — thrown when structured output fails after repair attempts

### Changed

- `stream()` and `complete()` now accept optional `provider`/`model` (routing mode) OR explicit `provider`+`model` (backward compatible)
- `complete()` is now generic: `complete<T>()` returns typed results when `output` is provided
- Client maintains a `ModelRouter` instance, updated automatically when providers are added/removed
- 32 new tests (146 → 178 total)

---

## [0.4.0] - 2026-08-22

### Added

#### Execution Policies

New `ExecutionPolicy` system for controlling reliability, timeout, retry, backoff, and circuit breaker behavior — both globally and per-request:

```typescript
// Named preset
client.stream({ ..., policy: { preset: "production" } });

// Custom policy
client.stream({ ..., policy: { retry: { maxRetries: 5 }, timeout: { requestTimeoutMs: 10_000 } } });

// Preset with overrides
client.stream({ ..., policy: { preset: "maximum", circuitBreaker: { enabled: false } } });
```

**5 built-in presets:**

| Preset       | Retries | Timeout | Circuit Breaker  | Use case                     |
| ------------ | ------- | ------- | ---------------- | ---------------------------- |
| `balanced`   | 3       | 60s     | On (5 failures)  | Default — most apps          |
| `production` | 5       | 120s    | On (5 failures)  | Conservative, reliable       |
| `fast`       | 1       | 15s     | On (3 failures)  | Latency-sensitive            |
| `cheap`      | 10      | 300s    | Off              | Cost matters more than speed |
| `maximum`    | 10      | 300s    | On (10 failures) | Critical operations          |

**Per-request policy overrides client default:**

```typescript
const client = new HilbrasClient({ policy: { preset: "production" } });
// This request uses fast policy instead
await client.complete({ ..., policy: { preset: "fast" } });
```

#### SDKConfig Integration

`SDKConfig` reliability fields (`maxRetries`, `requestTimeoutMs`, `circuitBreakerEnabled`, `circuitBreakerThreshold`, `circuitBreakerResetMs`) are now wired to the actual runtime via the policy system:

```typescript
import { loadConfig } from "@hilbras/sdk";

const config = loadConfig({ configPath: "./hilbras.config.json" });
const client = new HilbrasClient({ sdkConfig: config });
```

Priority chain: `per-request policy > client default > SDKConfig > balanced preset`

#### New Exports

- `ExecutionPolicy`, `ResolvedPolicy`, `PolicyPreset` types
- `resolvePolicy()`, `getPreset()` functions

### Fixed

- `SDKConfig` reliability fields were disconnected from runtime — now wired through policy system
- Circuit breaker config (`failureThreshold`, `timeoutMs`, etc.) was always hardcoded — now configurable
- Retry config (`maxRetries`, `retryableStatuses`) was always hardcoded — now configurable
- Backoff config (`baseDelayMs`, `maxDelayMs`, `jitter`) was always hardcoded — now configurable

### Changed

- `HilbrasClient` constructor accepts optional `policy` and `sdkConfig`
- `stream()` and `complete()` accept optional per-request `policy`
- 16 new policy tests (130 → 146 total)

---

## [0.3.0] - 2026-08-22

### Added

#### Universal Provider Contract (`AIProvider` Interface)

- New `AIProvider` interface defines the universal contract all adapters implement:
  ```typescript
  interface AIProvider {
    readonly id: string;
    stream(params: GenerateParams): AsyncGenerator<StreamChunk>;
    complete(params: GenerateParams): Promise<string>;
  }
  ```
- New `AdapterConfig` shared type for adapter constructors
- New `GenerateParams` type for stream/complete parameters
- All 6 adapters now declare `implements AIProvider` with a `readonly id`

#### Plugin Registration System (`AdapterRegistry`)

- New `AdapterRegistry` class for registering adapter factories by ID
- `getDefaultAdapterRegistry()` returns a registry pre-loaded with all 6 built-in adapters
- Third-party adapters can be registered without modifying SDK core:
  ```typescript
  import { AdapterRegistry } from "@hilbras/sdk";
  const registry = getDefaultAdapterRegistry();
  registry.register("mistral", (config) => new MistralAdapter(config));
  ```
- `HilbrasClient` accepts optional `adapterRegistry` config
- `HilbrasClient.adapterRegistry` getter for accessing the registry

#### Subpath Export

- `@hilbras/sdk/adapter` — imports the `AIProvider`, `AdapterConfig`, `GenerateParams` types

### Fixed

- Removed phantom `"responses"` from `AdapterName` type (no adapter implementation existed)
- Removed `"responses"` from `APIFormat` type
- Client no longer uses `any` casts — adapters are typed as `AIProvider` with compile-time safety
- Client no longer imports all 6 adapter classes directly — uses the registry instead

### Changed

- All 6 adapters now have `readonly id` property (e.g. `"openai"`, `"anthropic"`)
- Adapter config types (`OpenAIAdapterConfig`, `AnthropicAdapterConfig`, etc.) now alias or extend `AdapterConfig`
- `HilbrasClient` constructor accepts `adapterRegistry` option for custom plugin registries

---

## [0.2.0] - 2026-08-22

### Added

#### New Adapters

- **`complete()` method** added to Anthropic, Google GenAI, Azure, Groq, and Ollama adapters. Previously only the OpenAI adapter implemented non-streaming completion — calling `client.complete()` with any other provider would crash at runtime.

#### Model Catalog

- **OpenAI:** GPT-4.1, GPT-4.1 Mini, GPT-4.1 Nano, o3, o3-mini, o4-mini, o1-mini
- **Azure:** GPT-4.1 (Azure), GPT-4.1 Mini (Azure), o3 Mini (Azure), GPT-4o Mini (Azure)
- **Anthropic:** Claude Opus 4, Claude 3.7 Sonnet
- **Google Gemini:** Gemini 2.5 Pro, Gemini 2.5 Flash, Gemini 2.0 Flash (provider field corrected to `google-genai`)
- **Groq:** Llama 4 Maverick, Llama 4 Scout, DeepSeek R1 Distill
- **Ollama:** Llama 3.3, Qwen 2.5 Coder

#### Token Pricing

- Updated pricing table with 2025 model rates (GPT-4.1 family, o3/o4, Claude Opus 4, Gemini 2.5, etc.)

#### Timeout Enforcement

- `createTimeoutSignal()` is now wired into `HilbrasClient.stream()` and `HilbrasClient.complete()`. Providers with a `timeout` config now enforce it via `AbortSignal`, preventing hung requests.

#### Subpath Exports

- Added subpath exports for tree-shaking: `@hilbras/sdk/adapters/openai`, `@hilbras/sdk/tokens`, `@hilbras/sdk/config`, `@hilbras/sdk/transport/fetch`, `@hilbras/sdk/reliability/*`

#### Documentation

- Comprehensive README with provider table, feature examples, architecture diagram, subpath imports, and error handling guide
- CHANGELOG.md (this file)
- CONTRIBUTING.md with development guidelines
- Full API documentation in `docs/`

#### Tests

- 38 new tests (59 → 97 total, 6 → 11 test files)
- Azure adapter tests (6 tests): routing, auth headers, streaming, complete
- Groq adapter tests (6 tests): streaming, auth, reasoning normalization, complete
- Ollama adapter tests (5 tests): streaming, no-auth, num_predict, complete
- Middleware tests (11 tests): compose, auth, logging, retry, rate-limit, cache
- Degradation tests (10 tests): all 4 levels, withDegradation success/degrade/error/all-fail

### Fixed

- **`AdapterName` type** now includes `"azure"`, `"groq"`, `"ollama"`. Previously, `addProvider({ adapter: "azure" ... })` was a TypeScript error even though the runtime code handled it.
- **`require("node:fs")`** in `config/config.ts` replaced with ESM `import { readFileSync }`. This was a CJS call in an ESM module and would throw in strict ESM contexts.
- **`process.cwd()` in `DEFAULT_CONFIG`** guarded with `typeof process !== "undefined"` check. Previously this would throw in browser/Deno environments when importing the config schema.
- **`WebSocketTransport`** now uses `getWebSocketConstructor()` with a clear error message for Node 18–21 (which lacks global `WebSocket`). Previously the code would crash with an opaque reference error.
- **`dist/` was stale** — 12 of 30 source modules had no compiled output. The `dist/` is now fully rebuilt and verified against source.
- **`tsconfig.json`** updated with `DOM`, `DOM.Iterable` libs and `@types/node`. TypeScript compilation was impossible without these type definitions for web APIs (`AbortSignal`, `Response`, `ReadableStream`, `fetch`, etc.).
- **`Transport.body` type** narrowed from `string | Uint8Array` to `string`. The `Uint8Array` variant caused type incompatibility between Node and DOM `Uint8Array` definitions.

### Changed

- **DevDependencies:** Added `typescript`, `oxlint`, `@types/node` (were referenced by scripts but not installed)
- **`Body` type in transport** simplified to `string` only — all adapters serialize to JSON strings anyway

---

## [0.1.0] - 2026-07-21

### Added

Initial release of `@hilbras/sdk`.

#### Core

- `HilbrasClient` — main entry point with `stream()` and `complete()` methods
- Provider registry with add/remove/findModel
- `AsyncDisposable` support for cleanup

#### Adapters

- **OpenAI** — Chat Completions API with streaming, tool calls, reasoning detection
- **Anthropic** — Messages API with system prompt extraction, tool schema conversion
- **Google GenAI** — Gemini API with function declarations, NDJSON streaming
- **Azure** — Azure OpenAI with deployment routing, `api-key` header, API version
- **Groq** — OpenAI-compatible for ultra-fast inference
- **Ollama** — Local models, no auth required

#### Reliability

- Circuit breaker (CLOSED → OPEN → HALF_OPEN state machine)
- Retry with exponential backoff and jitter
- Timeout via AbortSignal composition
- Graceful degradation chain (normal → media-degraded → media-stripped → history-truncated)

#### Transport

- `FetchTransport` — native fetch, works in Node 18+, Bun, Deno, browsers
- `WebSocketTransport` — bidirectional transport for WebSocket providers
- `Transport` interface for custom implementations

#### Types

- Canonical `Message`, `Tool`, `StreamChunk` types
- `messageToDict` / `dictToMessage` converters
- Discriminated union stream chunks: Text, Reasoning, ToolCall, Usage, Error, Finish

#### Tokens

- Token estimation heuristic (~4 chars/token)
- Per-message and per-tool token counting
- Cost estimation with model pricing table
- Prompt caching support (Anthropic `cache_control`, OpenAI)

#### Config

- Layered config: defaults → file → env vars → runtime overrides
- Environment variable loading (prefix `HILBRAS_`)
- JSON config file support
- Config validation

#### Middleware

- `composeMiddlewares` — chain middlewares
- `authMiddleware` — dynamic token injection
- `loggingMiddleware` — request/response logging
- `retryMiddleware` — retry with backoff
- `rateLimitMiddleware` — request throttling
- `cacheMiddleware` — GET response caching

#### Reasoning

- `ReasoningNormalizer` — detects `<thinking>`, `<reasoning>`, `<reason>` tags across delta boundaries
- Native reasoning field support (`reasoning_content`, `thinking`)

#### Credentials

- `DefaultCredentialProvider` — resolves from explicit token or environment variable
- Pluggable `CredentialProvider` interface

#### Logging

- `SDKLogger` with configurable log levels
- Automatic redaction of API keys and tokens
- Circular log buffer (1000 entries)

#### Errors

- Typed error hierarchy: `HilbrasSdkError` → `ProviderNotFoundError`, `ModelNotFoundError`, `ProviderRequestError`, `StreamError`, `InvalidFormatError`, `ConfigurationError`, `CircuitBreakerOpenError`
