---
title: Bridge and middleware
description: Use a Vercel AI SDK provider inside Hilbras, or Hilbras policies inside ai — the two directions, their real signatures, and how to choose.
---

`@hilbras/ai-bridge` and `@hilbras/ai-middleware` connect the two SDKs. They
point opposite ways, and choosing the wrong one is the usual mistake:

| You have | You want | Package |
|---|---|---|
| An AI SDK provider (`@ai-sdk/openai`, …) | Hilbras routing, budgets, retries, circuit breaking | **`@hilbras/ai-bridge`** |
| Code that calls `ai`'s `generateText` / `streamText` | Hilbras budgets, timeouts, usage reporting | **`@hilbras/ai-middleware`** |

The bridge is the higher-commitment direction: the provider joins the engine's
execution path, so every policy applies. The middleware is the lower one: your
`ai` code stays as it is, and the policies wrap inside `wrapLanguageModel`.

## AI SDK provider → Hilbras engine

```ts fragment
// Cross-package: needs @hilbras/ai-bridge and @ai-sdk/openai installed, which
// the documentation guard does not provide to its isolated typecheck.
import { createAiSdkProvider } from "@hilbras/ai-bridge";
import { openai } from "@ai-sdk/openai";
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient({ budget: { sessionBudget: 5 } });

// `createAiSdkProvider(model, options?)` returns an `AIProvider`, which is what
// `addProvider` takes.
client.addProvider(createAiSdkProvider(openai("gpt-4o")));
```

The signature is `createAiSdkProvider(model: LanguageModelV4, options?: AiSdkProviderOptions): AIProvider`.
`options.id` defaults to `ai-sdk:<model.provider>`; set it when you need a stable
name to address in `provider:` on later calls.

The wrapped provider gets the engine's reservation, retry, timeout and
circuit-breaker behaviour, because it is now a normal engine provider. Token
usage reported by the AI SDK is forwarded, so settlement uses the real counts
rather than the estimate.

## Hilbras policies → `ai`

```ts fragment
// Cross-package: needs ai and @hilbras/ai-middleware installed.
import { wrapLanguageModel } from "ai";
import { createHilbrasMiddleware } from "@hilbras/ai-middleware";

const model = wrapLanguageModel({
  model: openai("gpt-4o"),
  middleware: createHilbrasMiddleware({
    workspaceId: "ws_123",
    timeoutMs: 30_000,
    onUsage: (usage) => console.log(usage.inputTokens, usage.outputTokens),
    onError: (error) => console.error(error),
  }),
});
```

`createHilbrasMiddleware(options?: HilbrasPolicyOptions): LanguageModelV4Middleware`
takes:

| Option | Purpose |
|---|---|
| `workspaceId` | attaches usage and audit records to a workspace |
| `budgetUsd` | budget ceiling forwarded to downstream policy layers |
| `timeoutMs` | per-call timeout; the request is aborted when it elapses |
| `onUsage` | called once per generate or stream completion with token counts |
| `onError` | called when the model throws or streams an error part |
| `onStreamEnd` | called exactly once when a stream terminates, for any reason |

`onStreamEnd` is the one worth understanding: `completed` is **false** when the
stream closed without a finish part — a provider error, a mid-stream failure, or
the consumer cancelling. An accounting layer needs that distinction, because a
truncated stream must not be billed as a completed one.

```ts
createHilbrasMiddleware({
  onStreamEnd: ({ completed, usage }) => {
    meter.record({ completed, usage }); // completed === false means don't bill
  },
});
```

`withHilbrasPolicies` is the same policy set as a higher-level wrapper, for
callers who would rather not build the `wrapLanguageModel` call themselves.

## Which one

- **Use the bridge** when the SDK's routing, budgets or circuit breaker are the
  reason you are here — they only apply to providers inside the engine.
- **Use the middleware** when you have working `ai` code and want spend control
  without rewriting call sites.

Neither direction vendors the other: the bridge carries the `LanguageModelV4`
contract, not the provider packages, so `@ai-sdk/openai` stays yours to install.

## Related

- [Providers](/docs/guides/providers/) — the 28 catalog entries, addressable by id.
- [Core concepts](/docs/guides/concepts/) — what the policies actually do.
- [Migration](/docs/guides/migration/) — moving off `ai` entirely.
