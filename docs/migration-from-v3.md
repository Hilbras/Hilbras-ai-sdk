# Migrating from v3 to v4

v4.0 moved four defaults toward the secure option. Everything else in the
release is additive, so most upgrades are a version bump plus a decision on
each item below.

| # | Change | Who is affected | Effort |
|---|---|---|---|
| 1 | `trustClientFields` defaults to `false` | Next.js `createChatHandler` / `createCompletionHandler` users who let the browser pick the model, tools or sampling | one option |
| 2 | Request signing defaults to profile `v2` | Anyone signing requests whose verifier expects the v1 wire format | one option, or upgrade the verifier |
| 3 | Browser runtimes no longer read environment credentials | Apps resolving provider keys from `process.env` inside a browser bundle | pass the key explicitly, or proxy through your server |
| 4 | `complete()` settles budgets against reported usage | Anything asserting exact `costReport()` totals | re-baseline assertions |

---

## 1. `trustClientFields` now defaults to `false`

The Next.js handler family used to read `model`, `tools`, `maxSteps`,
`maxTokens` and `temperature` from the request body. On a public route, that
let any caller choose which model you pay for.

```ts
// v3: the client's body.model reached the provider
// v4: the configured model wins, and body.model is ignored
import { createChatHandler } from "@hilbras/sdk/nextjs";

export const { POST } = createChatHandler({
  provider: "openai",
  model: "gpt-4o",
});
```

If your UI genuinely needs a per-request choice, opt in explicitly and keep an
allowlist. `context.effective` holds the fields the handler will actually use,
after `trustClientFields` and the limits have been applied:

```ts
import { createChatHandler } from "@hilbras/sdk/nextjs";

const ALLOWED = new Set(["gpt-4o", "gpt-4o-mini"]);

export const { POST } = createChatHandler({
  provider: "openai",
  model: "gpt-4o",
  trustClientFields: true,
  onRequest: async (context) => {
    if (!ALLOWED.has(context.effective.model)) {
      throw new Error(`Model not allowed: ${context.effective.model}`);
    }
  },
});
```

`createChatEndpoint`, `createChatAction` and the completion forms already
defaulted to `false`; nothing changes for them.

## 2. Request signing defaults to profile `v2`

v2 binds the body digest, the key ID and a per-request nonce into the signature.
v1 signs the request line and headers only, so a captured v1 signature can be
replayed against a different body — which is why the default changed.

```ts
import { RequestSigner } from "@hilbras/sdk";

// v4 default: v2
const signer = new RequestSigner({
  secret: process.env.API_SIGNING_SECRET ?? "",
  keyId: "key-2026-11",
});

const signed = signer.sign("https://api.example.com/v1/chat", {
  method: "POST",
  body: JSON.stringify({ messages: [] }),
});

console.log(signed.signatureInput); // includes profile="v2"
```

Your verifier must use the same profile. During a rolling upgrade, keep the old
profile until every verifier understands v2:

```ts
import { RequestSigner } from "@hilbras/sdk";

const legacySigner = new RequestSigner({
  secret: process.env.API_SIGNING_SECRET ?? "",
  profile: "v1", // temporary, until the verifier is upgraded
});

console.log(legacySigner.profile); // "v1"
```

`signAsync()` was added in v4.0 and produces byte-identical output to `sign()`
while using WebCrypto, so it works in browsers, edge workers, Bun and Deno:

```ts
import { RequestSigner } from "@hilbras/sdk";

const signer = new RequestSigner({ secret: process.env.API_SIGNING_SECRET ?? "" });

const signed = await signer.signAsync("https://api.example.com/v1/chat", {
  method: "POST",
  body: JSON.stringify({ messages: [] }),
});

console.log(signed.headers["x-hilbras-signature"] !== undefined); // true
```

## 3. Browser runtimes no longer read environment credentials

Ambient `process.env` in a browser bundle is a bundler shim; values there were
inlined at build time and are visible to every visitor. v4 refuses to read them.

```ts
import { hasAmbientEnvironment } from "@hilbras/sdk";

if (!hasAmbientEnvironment()) {
  // Browser: send the request through your own backend instead of holding
  // a provider key in the page.
  console.warn("run this call server-side");
}
```

Server-side code is unaffected, and jsdom/happy-dom under Node still counts as
server-side, so SSR and tests keep working.

## 4. `complete()` settles budgets against reported usage

v3 reserved input-only cost and never reconciled unary requests, undercounting
output-heavy models by roughly 4.8x. v4 settles against the usage the provider
reports, so `costReport().totalActual` is higher — and closer to your bill.

Two things to know:

- **Reservations use `maxTokens`.** Set it and the reservation matches what the
  call can actually cost. Without it the SDK assumes
  `budget.estimatedOutputTokens` (default 256).
- **`perRequestBudget` is a hard ceiling** enforced before dispatch;
  `sessionBudget` is a running total that a settle can exceed. See
  [Cost & Budget](cost-and-budget.md).

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient({
  budget: {
    sessionBudget: 5,
    perRequestBudget: 0.05,
    estimatedOutputTokens: 512,
  },
});

await client.complete({
  provider: "OpenAI",
  model: "gpt-4o",
  messages: [{ role: "user", content: "hello" }],
  maxTokens: 512, // makes the reservation honest
});
```

## Additive changes — no action required

These landed in the same release and are safe to adopt at your own pace:

| Area | What you can now do |
|---|---|
| SSRF | `validateResolvedHostname()` checks every DNS answer; `client.addProviderFromCatalogStrict()` runs it before registering; `PinnedDnsTransport` validates at connect time to close rebinding |
| SSE | `parseSSEStream(stream, { maxFrameBytes })` raises the 1 MiB per-frame bound; a hostile unterminated stream throws `SseFrameTooLargeError` instead of exhausting the heap |
| Provider IDs | `"openai"`, `"OpenAI"` and `"OPENAI"` all resolve to the same registered provider (#121) |
| Agents | Tool arguments are validated against each tool's declared JSON Schema before execution; only declared `required` / `type` / `enum` / bounds / `additionalProperties: false` are enforced |
| Runtime | `isServerRuntime()`, `isBrowserRuntime()`, `hasAmbientEnvironment()` are exported so your code branches on the same signals the SDK uses |

## Verifying the upgrade

```bash
npm install @hilbras/sdk@4
npx tsc --noEmit
npm test
```

If you pin exact cost figures in assertions, re-baseline them: the v3 numbers
were the undercount, not the truth.
