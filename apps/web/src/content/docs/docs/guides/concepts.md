---
title: Core concepts
description: How the engine resolves a provider, reserves a budget, applies an execution policy, and what a stream chunk actually contains.
---

## The request path

Every call goes through the same stages, in this order:

1. **Resolve provider and model.** Either the explicit `provider`/`model` you
   passed, or a routing decision when you pass `task` and capability flags.
2. **Admit tools.** A tool the policy denies is rejected before the provider
   sees its schema.
3. **Reserve budget.** The worst-case cost is computed from the prompt tokens
   and `maxTokens` and reserved against the session budget.
4. **Execute.** The adapter builds the request, the transport applies
   middleware, the policy supplies timeouts and retry decisions.
5. **Settle.** The reservation is replaced by the measured cost and the usage
   chunk is emitted.

A failure after step 3 releases the reservation, so a retried request does not
accumulate reservations.

## Execution policy

A policy is one object covering retries, backoff, timeout and the circuit
breaker. Five presets set all four at once:

| Preset | Intent |
|---|---|
| `production` | Conservative: more retries, longer timeout, breaker enabled. |
| `fast` | Fail fast: fewer retries, short timeout. |
| `cheap` | Cost-oriented: tighter fallback and timeout budgets. |
| `maximum` | Highest tolerance for retries and slow providers. |
| `balanced` | The default when no policy is given. |

```ts
const policy = {
  preset: "production",
  timeout: { requestTimeoutMs: 30_000 },
  retry: { maxRetries: 4 },
} as const;
```

Individual fields always win over the preset, and a per-call `policy` wins over
the client's default.

### Circuit breaker

The breaker is per provider. It opens after `failureThreshold` consecutive
failures, fails calls immediately while open, then allows `halfOpenMaxCalls`
probes after `timeoutMs`. A successful probe closes it. An open breaker is a
`CircuitBreakerOpenError`, which is not retryable.

## Budgets and reservations

```ts
const client = new HilbrasClient({
  budget: { sessionBudget: 5, perRequestBudget: 0.1 },
});
```

`sessionBudget` is the ceiling for the client's lifetime; `perRequestBudget` is
the ceiling for one call. Both are USD.

The important property is **fail closed**: the estimate happens before
execution, and a model with no price cannot satisfy the estimate, so an
unpriced model under a budget is rejected rather than allowed to spend
untracked. Fallbacks go through the same check, so a budget cannot be bypassed
by failing over to a provider the tracker does not know.

`client.costReport()` returns totals, the split by provider and phase, the
currently reserved amount, and whether the budget was exceeded.

### What the budget does and does not bound

A call **reserves its estimate, then settles at the measured cost**, and it is
the settlement that consumes the budget. Two consequences worth knowing before
you rely on a number:

- A single call can overshoot. The estimate comes from the prompt plus either
  `maxTokens` or `estimatedOutputTokens`; a provider that reports more usage
  than that settles above it. The overshoot is recorded honestly — the report
  shows the real cost — and the *next* call is refused. If you need a hard
  per-call ceiling rather than a fast refusal, set `maxTokens` to the bound you
  actually want, because that is the figure the estimate uses.
- `maxTokens` does not itself bound spend. It bounds the estimate, which bounds
  the decision; the ledger follows what the provider reports.

Every path settles the same way — `complete`, `stream`, `streamText`,
structured output, and the five multi-modal calls. A failed request releases its
reservation without recording a cost, so a retry does not consume budget twice.

### What the multi-modal paths reserve

`embed`, `rerank`, `generateImage`, `generateSpeech` and `transcribe` reserve
before the provider is called, exactly like chat. Two of them are billed per
token and two per unit, and the price table carries both shapes:

| Call | Billed | Reserved |
|---|---|---|
| `embed`, `rerank` | per token | the estimate, then settled at reported usage |
| `generateImage` | per image | `n` × the per-image price |
| `generateSpeech` | per character | the character count × the per-character price |
| `transcribe` | per second of audio | one second — the duration is unknown until the file is read |
| `generateVideo` | per clip | one clip; the poll runs inside the same reservation |

The transcription floor is deliberate: an unknown duration reserves **one unit**
rather than zero, so the call is never mistaken for free. If you know the
duration, pass it and the reservation will match.

`estimateCost(input, output, provider, model, unitAmount?)` exposes the same
arithmetic, and `priceUnitFor(provider, model)` tells you whether a model is
priced per image, second or character.

## Fallbacks and routing

A fallback runs only when it is both declared by its provider and priced. When
you omit `provider` and `model` and pass `task`, the router scores candidates
against the capability flags you set:

```ts
const answer = await client.complete({
  task: "classify this ticket",
  needsStructuredOutput: true,
  budget: "low",
  messages,
});
```

`needsVision`, `needsTools`, `needsReasoning` and `needsStructuredOutput` filter
candidates; `maxCost` and `budget` constrain the survivors; `excludeModels` and
`preferredProvider` tilt the choice.

## The stream chunk model

`stream()` yields a discriminated union. Narrowing on `type` is exhaustive:

| `type` | Payload |
|---|---|
| `text` | `text` |
| `reasoning` | `text` — provider thinking tokens, normalised |
| `tool_call` | `id`, `name`, `argumentsDelta`, `index`, `done` |
| `usage` | `inputTokens`, `outputTokens`, `totalTokens` |
| `finish` | `reason` — why generation ended |
| `performance` | `timeToFirstToken`, `totalDuration`, `tokensPerSecond`, `retries`, `circuitBreakerUsed` |
| `error` | `message`, `retryable` |

Tool-call arguments arrive as deltas and must be accumulated per `index` until
`done` is true. `streamText()` does this for you, and adds a multi-step loop
(`maxSteps`, `toolExecution`, `onStepFinish`).

## Structured output

Pass `output` with a schema to get typed data back. The engine validates the
model's response and runs a repair loop when it is malformed, so a bad first
parse is retried with the parse error included rather than thrown.

Two ways to build it, and the difference matters:

```ts
import { HilbrasClient, jsonSchema } from "@hilbras/sdk";

const client = new HilbrasClient();
const messages = [{ role: "user" as const, content: "Extract the name and age." }];

// `jsonSchema` and `zodSchema` already return a StructuredOutputConfig, so the
// result is passed whole:
const fromHelper = await client.complete({
  provider: "openai",
  model: "gpt-6-astra",
  messages,
  output: jsonSchema<{ name: string; age: number }>({
    type: "object",
    properties: { name: { type: "string" }, age: { type: "number" } },
    required: ["name", "age"],
  }),
});

// A hand-written validator goes under `schema`, which is the config's field:
const fromValidator = await client.complete({
  provider: "openai",
  model: "gpt-6-astra",
  messages,
  output: {
    schema: {
      safeParse: (value: unknown) =>
        typeof value === "object" && value !== null && "name" in value
          ? { success: true as const, data: value as { name: string } }
          : { success: false as const, error: new Error("expected { name }") },
    },
  },
});

void fromHelper;
void fromValidator;
```

Writing `output: { schema: jsonSchema(...) }` is a type error — the helper
already returns the config.

### Any schema library

`standardSchema()` takes anything implementing
[Standard Schema v1](https://github.com/standard-schema/standard-schema), which
Zod, Valibot and ArkType all ship. The same call site then works with each:

```ts fragment
// `valibot` is not a dependency of @hilbras/sdk, so this is a fragment: the
// guard typechecks standalone blocks against the package's own deps alone.
import * as v from "valibot";
import { standardSchema } from "@hilbras/sdk";

const fromValibot = await client.complete({
  provider: "openai",
  model: "gpt-6-astra",
  messages,
  output: standardSchema(v.object({ name: v.string() })),
});
```

`zodSchema` exists because Zod is the common case; `standardSchema` is the
library-agnostic path. The difference is not cosmetic — Valibot validates through
`~run` and has no `safeParse`, so it could not be passed to `output` at all
before this adapter. Validation errors are the library's own wording, joined with
`;` when several fields fail.

`streamObject()` is the streaming counterpart: it yields partial objects as
they are assembled, plus the usual stream chunks.
