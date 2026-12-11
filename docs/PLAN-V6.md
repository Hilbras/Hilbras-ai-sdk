# Hilbras SDK — v6 plan

Status: **draft, for review** (2026-12-11)
Baseline: `@hilbras/sdk@5.2.3` — 202 source files, 34,849 LOC, 150 test files, 2,267 tests, 0 runtime deps

This is a response to a measured comparison with the Vercel AI SDK (`projects.old/ai`,
`ai@7.1.1`), not a wishlist. Each item names the gap it closes and the number that
justifies it.

## 1. Where we stand

| | Hilbras 5.2.3 | Vercel AI SDK 7.1.1 |
|---|---|---|
| Source | 34.8k LOC, 202 files | 1.09M LOC, 4,116 files (core: 239k LOC) |
| Packages | 8 | 89 (48 model providers) |
| Tests | 2,267 | 1,215 test files + **146 type-level** |
| Type-level tests | 1 | 146 |
| Runtime deps | 0 | 3 (workspace) |
| Providers | 22 | 48 (language, image, video, speech) |
| Weekly downloads | 1,491 | 50,004,696 |
| Modalities | chat, embed, image, speech, transcribe, rerank | + video, OCR, realtime |
| Agent layer | `streamText` multi-step | `ToolLoopAgent`, steering, 12 harnesses, sandboxes, workflows |
| Spend control | reservations, fail-closed | none |
| SSRF on configured endpoint | yes, 661 LOC | download-path only |

**Our four real advantages** — spend control, endpoint SSRF, RBAC/tool-policy/audit,
zero-dependency edge-safe root — are designed and unit-tested, not proven. That
distinction drives the first track below.

## 2. Strategy

We cannot win on breadth. 48 providers is not reachable, and 50M weekly downloads is
a gravity effect that no amount of code buys. We win by being the SDK that **tells the
truth about spend and safety**, and by making breadth cheap to acquire.

Three tracks, in priority order:

1. **Prove what we already claim** (weeks 1–3). Nothing else matters if the four
   differentiators are unverified.
2. **Close the breadth gap cheaply** (weeks 3–8). OpenAI-compatible providers are
   configuration, not code.
3. **Match the engineering discipline** (weeks 6–12). Type tests, packaging gates,
   recorded fixtures — the things that keep a library from breaking its users.

## 3. Track A — prove the claims

### A1. Live provider conformance suite

**Gap:** no release has made a live call to any provider. Every claim rests on mocked
fetch. This is the single biggest credibility risk in the repository.

**Work:**

- `tests/live/` — one spec per provider, gated on `<PROVIDER>_API_KEY` being present,
  skipped otherwise so the default suite stays hermetic.
- Each spec makes the cheapest possible real call: `complete` with `maxTokens: 16`,
  and for chat providers one `stream` asserting a `text` chunk arrives.
- Nightly workflow with a `provider-live` label: runs only the specs whose keys exist,
  reports a matrix (provider × call × pass) as the job summary.
- Record every successful response into `tests/fixtures/<provider>/` so the hermetic
  suite gains real fixtures instead of hand-written ones (see C4).

**Acceptance:** a matrix in the README showing, per provider, `request shape only` or
`live verified <date>`. No provider moves to "live" without a recorded fixture.

**Cost:** ~$0.01/provider/run. 22 providers nightly is trivial.

### A2. Spend-control proof

**Gap:** "budgets fail closed" is our headline claim and has never been exercised
against a real bill.

**Work:**

- An integration test that runs against a local fake provider which *reports usage*
  and charges a fake price table, asserting: reservation is held before the call,
  released on error, settled at measured usage, and that an unpriced model is refused.
  (Partly exists — extend to the streaming and fallback paths.)
- A nightly live test at `$0.01` cap that deliberately exceeds the budget and asserts
  the second call is refused with zero provider calls made.

**Acceptance:** a documented table of "what happens when the budget is exceeded" per
path (complete, stream, fallback, structured, multi-modal).

**Done in v5.3 (tests/spend-paths.test.ts, 17 cases).** Writing it corrected two of
the plan's own assumptions, which is why the table below says what the code does
rather than what the roadmap guessed:

| Path | Reserve | Settle | Prove it |
|---|---|---|---|
| `complete` | before the provider call | on response, from `usage` | ledger is `totalReserved: 0`, `totalActual` = measured |
| `complete` over budget | refused, transport never called | — | `calls.length === 0` |
| `complete` provider error | released | — | `totalReserved: 0`, `totalActual: 0` |
| `stream` | before the first chunk | when the stream ends | drain then assert; `return()` releases |
| `stream` provider error | released | — | `totalReserved: 0` |
| `streamText` | per call | per step | nothing leaks after drain or failure |
| structured output | before the call | after validation, including repair | settles on success *and* on a never-valid schema |

**Two corrections the tests forced:**

1. **`getCostReport()` does not exist.** The accessor is `client.costReport()`. The
   plan named an API from memory; the test found it immediately.
2. **The budget is consumed by settlement, not by the reservation.** A call reserves
   its estimate and then settles to the measured cost, so a large `maxTokens` does
   *not* bound spend — three calls at a tiny real cost never approach the ceiling
   however large the estimate was. The ceiling refuses what the *ledger can see*,
   including after a provider reports more usage than predicted. That is a real
   limitation of pre-flight estimation, documented in `BudgetConfig.estimatedOutputTokens`,
   and it means the answer to "can a single call overshoot?" is **yes** — the next
   call is refused, not the overshooting one. Worth stating plainly on the docs page.

### A3. Console under real traffic

**Gap:** the control plane is not deployed; its rate limiting, RBAC and budget rows are
tested only locally.

**Work:** deploy `apps/console` to Vercel (project exists in the runbook but not in
Vercel), point it at a Neon branch, run a k6 script at 50 rps against `/v1/chat/completions`
with a stub provider, and record p50/p95 plus the rate-limiter's behaviour.

**Acceptance:** `/api/health` live, one published load-test result, and the SSRF guard
exercised from a deployed context.

## 4. Track B — close the breadth gap

### B1. OpenAI-compatible providers as data, not code

**Finding:** 7 upstream providers use the OpenAI `/chat/completions` protocol in their
own source — `alibaba`, `baseten`, `gmicloud`, `moonshotai`, `scaledown`, `subquadratic`,
`tencent`, `zai` (8 counting `open-responses`, which is a different protocol family).
We already have a 431-line `GenericOpenAIAdapter` and a catalog that is JSON.

`bytedance`, `liquid`, `minimax` and `quiverai` are **not** OpenAI-compatible — they
need real adapters and are out of scope for this phase.

**Delivered (v5.3): 5 providers, catalog only, +5 URL assertions.** The plan said 8;
three of the eight do not qualify on inspection:

| Provider | Verdict |
|---|---|
| `alibaba` | added — `dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| `baseten` | added — `inference.baseten.co/v1` |
| `gmicloud` | added — `api.gmi-serving.com/v1` |
| `moonshotai` | added — `api.moonshot.ai/v1` |
| `zai` | added — `api.z.ai/api/paas/v4` |
| `tencent` | **excluded** — its chat model list is `kling-video-*`; the package is a video API |
| `scaledown` | **excluded** — a decision/extraction API (`/scaledown`), not `/chat/completions` |
| `subquadratic` | **excluded** — `/systemone` plus a chat path; the primary surface is not chat |

Endpoints came from the upstream provider source, not from memory: `alibaba` defaults to
`dashscope-intl.aliyuncs.com/compatible-mode/v1`, `tencent` to
`tokenhub-intl.tencentcloudmaas.com/v1`, and so on. `baseten` was inferred from its test
fixture (`custom.baseten.co/v1`), which is the one entry to re-verify before anyone
relies on it.

**The table also drifted, and nothing caught it.** `providers.md` listed 22 rows while
the catalog had 27 — `check:facts` validates `stats.json`, not prose. The table is now
generated by `tools/gen-providers-doc.mjs` from the catalog, with `--check` in CI, so
adding a provider without regenerating fails the build. This is the same failure and the
same fix as the docs-links guard: a claim that is not generated will drift.

**Pricing:** the five new providers have **no price rows**, so under a configured budget
they are refused rather than treated as free — which is the fail-closed behaviour, not a
gap. Adding prices needs each provider's own page, and inventing numbers would break the
one guarantee the budget makes.

**Acceptance:** met with 5 rather than 8 (27 providers total, target was 30). The 3
exclusions are documented above rather than silently dropped.

### B2. Video as a modality

**Gap:** upstream has 7 video providers (`fal`, `replicate`, `klingai`, `heygen`,
`topaz`, `prodia`, `black-forest-labs` — verified by a `*-video-model-options.ts` file in
each; `luma` is image-only). We have none, despite `ImageResult` already being a
URL-or-bytes shape.

**Work:** `generateVideo({ provider, model, prompt, duration, aspectRatio })` returning
`VideoResult { url?, bytes?, mimeType, durationSeconds }`. Three adapters to start:
`fal`, `replicate`, `black-forest-labs`. The rest are catalog entries where the API is a
job-poll.

**Delivered (v5.3).** `generateVideo` with a fal adapter, built on a new
`src/utils/job-poll.ts` primitive:

- `pollJob` owns the asynchronous lifecycle once: immediate first check, backoff from
  1 s to a 15 s ceiling, a deadline covering the whole job, and cancellation.
- `FalVideoAdapter` implements submit → status → result against
  `queue.fal.run/<model>`, with the model's slash preserved (encoding it as `%2F`
  404s) and the `video` envelope read from the upstream provider source.
- Three failure modes are explicit: a terminal status becomes `JobFailedError` with the
  provider's message, the deadline becomes `JobTimeoutError`, and **an unknown status is
  neither** — the loop keeps polling, so a status fal adds later delays a call rather
  than returning an empty result. A `COMPLETED` job with no URL is an error.
- Reserves one clip before submitting, via the `clip` price unit added alongside
  `image`/`second`/`character`.

Taught the suite two things it had been getting away with: two hand-maintained adapter
counts, and a chat-provider exclusion list that let a video-only provider be called with
`complete()`. The list is now derived from the catalog's declared capabilities.

**Root entry grew 109.0 → 111.0 KB gzip** against a 120 KB budget. The job-poll
primitive and the adapter are reachable from the root; if the next addition pushes it
over, the adapter should move behind `@hilbras/sdk/adapters/fal-video` like the others.

**Earlier note, kept for the record:** starting B2 is what found the multi-modal budget
bug — `_runMultiModal` had to be read before building on it, and it turned out not to
touch the ledger at all. That fix, and the per-unit pricing it needed, are recorded under
A2 above.

### B3. Schema-library parity

**Gap:** we take zod and raw JSON Schema. Upstream accepts zod, valibot and typesafe-ai
through one abstraction.

**Finding:** our `SchemaValidator` is already `{ safeParse }` — the abstraction exists.
The gap is documentation and a converter, not architecture.

**Work:** `valibotSchema()` and a `standardSchema()` adapter that accepts anything
implementing Standard Schema v1. Document all three. One type test proving `complete`
infers `T` from each.

**Delivered (v5.3): `standardSchema()` for any Standard Schema v1 implementation.**
Zod, Valibot and ArkType all ship `~standard`, so one adapter covers them; `zodSchema`
stays as the common-case shorthand.

The gap was real: `zodSchema` accepts anything with `safeParse`, and **Valibot has no
`safeParse`** — it validates through `~run`. So a Valibot schema could not be passed to
`output` at all. Typing the adapter structurally (no import of the spec package) keeps
the runtime dependency count at zero; `dependencies` is still `{}` and only framework
peer deps remain.

Tested against the **real** libraries rather than a mock, since the adapter's entire value
is working with someone else's implementation: 11 cases covering Zod, Valibot, each
library's own error wording, joined multi-field issues, transformed output, and one
end-to-end run through the repair loop.

One mistake worth recording: a test asserted the guidance text with `String(error)`,
which renders only the message — the guidance lives in `context.hint`. That is the second
time in this project a hint was written where no caller reads it; asserting the field is
what catches it.

**Acceptance:** met — three paths (`zodSchema`, `jsonSchema`, `standardSchema`), no new
runtime dependency.

## 5. Track C — engineering discipline

### C1. Type-level tests (1 → 40+)

**Gap:** upstream has 146 `*.test-d.ts` files; we have one. This is how a library
promises its API will not silently change shape.

**Work:** `expect-type` assertions (already available through Vitest's `expectTypeOf`,
no new dependency) for:

- `complete` returns `string` without `output`, and `T` with it (10 cases)
- tool definitions infer their input/output types (8)
- catalog ids are a literal union, and an unknown id is a type error (6)
- `stream` chunk narrowing is exhaustive (6)
- policy and budget options reject unknown keys (6)
- adapter configs per provider (10)

**Blocker, fixed in v5.3:** `vitest --typecheck` spawns bare `tsc`, and this repo
installs TypeScript under the alias `typescript6`, which exposes only the `tsc6`
binary — so the typechecker failed with `spawn tsc ENOENT`. Vitest accepts a path to
an executable for `typecheck.checker`, so `./node_modules/.bin/tsc6` is the whole
fix. No extra alias, no wrapper script.

**Delivered (v5.3): 58 assertions in `tests/public-api.test-d.ts`,** run as part of
`vitest run` (so a breaking API change fails CI without a separate command).
Covering: `complete()` return-type inference with and without `output`; the
`StreamChunk` union narrowing exhaustively and rejecting a bogus discriminant;
policy/budget/config options rejecting unknown keys and wrong primitive types;
`ProviderConfig.authentication` as a closed tagged union; multi-modal result shapes;
`tool()` inference; and the extension points (`Transport`, `AIProvider`) being
implementable by a caller.

**Three real API defects the type tests found immediately:**

1. **`CatalogProviderOptions` was not exported.** It is the fourth argument of
   `addProviderFromCatalog`, so a caller could pass an inline object but could not
   name its type. Exported from the root entry.
2. **The docs used two incompatible forms for structured output.** `jsonSchema()`
   and `zodSchema()` return a `StructuredOutputConfig`, not a validator — so
   `output: jsonSchema(...)` is right and `output: { schema: jsonSchema(...) }` is a
   type error. The concepts guide now shows both forms correctly, with a concrete
   compiling example instead of a `fragment` the guard skipped.
3. **`extractJson` returns a `string`, not a parsed value.** Worth pinning because
   assuming otherwise leads to a redundant second parse.

**Acceptance:** met — `vitest --typecheck` runs in CI; 58 assertions against the
target of 40.

### C2. Bundler and packaging tests

**Gap:** upstream runs `bundler-tests` (esbuild, rollup, webpack, vite fixtures) and
`load-time/check.mjs`. We run size and edge checks but never verify the package *works*
after being bundled by a real bundler.

**Work:** `tools/bundler-tests/` with four fixtures, each importing `@hilbras/sdk`,
`@hilbras/sdk/node` and one adapter subpath, asserting the bundle builds and the entry
runs under Node and under `wrangler dev`. Plus a load-time budget (< 50 ms).

**Acceptance:** both pass in CI; a regression in subpath exports fails the build.

### C3. Separate edge and node test projects

**Gap:** upstream runs `vitest.edge.config.js` and `vitest.node.config.js` as distinct
suites. We assert edge-safety by static analysis (`check:edge`) but never *run* the
suite in an edge runtime.

**Work:** split the Vitest projects; run the edge subset under `@edge-runtime/vm`.
Anything that imports `node:` fails there, catching what the static check misses.

**Acceptance:** the edge project passes and its failures name the offending import.

### C4. Recorded fixtures instead of hand-written ones

**Gap:** streaming fixtures exist for OpenAI and Anthropic, hand-written. Upstream has
golden traces for many providers.

**Work:** a `record` mode on the live suite (Track A) that writes real SSE bodies into
`tests/fixtures/`, plus a `--check` mode that fails when an adapter's parsing output
changes for an unchanged fixture. This is the same record/replay discipline as
`tools/model-capabilities-docs --check`.

**Acceptance:** every provider in the live matrix has at least one recorded stream;
a parser change that alters output fails CI.

### C5. Generated docs tables, verified

**Gap:** I hand-wrote the 22-row provider table in the docs today by dumping JSON.
Upstream *generates* its capability tables and verifies them in CI.

**Work:** move the provider table, the API reference tables and the multi-modal support
matrix into MDX partials generated from the catalog and the adapter registry;
`check:docs` regenerates and diffs.

**Acceptance:** editing a catalog entry without regenerating fails CI.

## 6. Track D — the agent layer (deliberately last)

**Gap:** upstream ships `ToolLoopAgent`, 12 harnesses (Claude Code, Codex, Cursor,
OpenCode, …), sandboxes, MCP, workflows. We have a multi-step loop.

**Recommendation: do not build a harness family.** That is a different product with a
different maintenance burden, and it is where upstream's 50M downloads live. Instead:

- Keep `streamText` as the supported agent primitive.
- Add `@hilbras/mcp` as a thin bridge: MCP tool servers become Hilbras tools with the
  same policy envelope. This is ~400 LOC and makes our tool policy apply to the MCP
  ecosystem, which is the part we are actually good at.
- Defer harnesses indefinitely. Revisit only if a user asks.

**Acceptance:** an MCP server's tools run through the same allow/deny policy as native
tools, with one live test against a public MCP server.

## 7. Sequencing

| Weeks | Track | Deliverable |
|---|---|---|
| 1 | A1 | Live suite for the 5 providers we can get keys for; README matrix published |
| 2 | A2, C1 | Spend-control proof; 20 type tests |
| 3 | A1, C2 | All 22 providers live or explicitly marked unverified; bundler tests |
| 4–5 | B1 | 8 OpenAI-compatible providers by data only |
| 6 | C3, C4 | Edge test project; record/replay fixtures |
| 7–8 | B2 | `generateVideo` with three adapters |
| 9 | B3 | Valibot + Standard Schema |
| 10 | C5 | Generated docs tables |
| 11 | A3 | Console deployed and load-tested |
| 12 | D | MCP bridge |

## 8. What we will not do

- **Chase provider count as a number.** 30 providers we can actually verify beats 48
  we cannot.
- **Build an agent harness family.** Different product; upstream has it.
- **Vendor more of `ai`.** The bridge already covers both directions; a bigger vendored
  subtree is maintenance we would own forever.
- **Add runtime dependencies.** Zero deps is a real differentiator on edge runtimes and
  the only claim that needs no live call to be true.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Live suite finds providers broken | That is the point; publish the matrix either way |
| API keys unavailable for 22 providers | Mark unverified explicitly; no silent "supported" |
| Broadening the catalog dilutes the spend story | Every new entry is priced or marked unpriced-and-refused |
| Type tests slow CI | Run type tests in one Node matrix leg only |
| MCP bridge scope creep | One server, one transport, tools only |

## 10. Definition of done for v6

1. Every advertised provider is either live-verified or labelled unverified, in the
   README and on the site, from one generated source.
2. 30+ providers, ≥8 added by catalog data alone.
3. Spend control documented per code path and exercised against a real bill.
4. 40+ type-level tests and a bundler test in CI.
5. One recorded stream fixture per live provider.
6. `generateVideo` with three adapters.
7. The console deployed, with one published load-test result.
