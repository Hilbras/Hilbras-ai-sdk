# Security & SSRF Protection

`@hilbras/sdk` is SSRF-safe by default starting in v0.9.3. A misconfigured
or malicious provider cannot point the SDK at the AWS instance metadata
service, internal services, or unsafe URL schemes.

## What is blocked

`HilbrasClient.addProvider()` validates the `baseUrl` through
[`validateBaseUrl()`](../src/security/url-guard.ts) before any HTTP request
is constructed.

By default, the validator rejects:

- **Non-https URLs** (e.g. `http://api.example.com`)
- **Cloud instance metadata** (`169.254.169.254`, `fd00:ec2::254`, and the
  IPv6 forms that encode them) — *always blocked,* even when insecure is
  explicitly allowed
- **Private network ranges** (`10.*`, `172.16-31.*`, `192.168.*`, `fc00::/7`)
  unless `allowPrivateNetwork: true` is also set
- **Unsafe schemes**: `file:`, `javascript:`, `data:`, `blob:`, `ftp:`,
  `gopher:`, `ws:`, `wss:`

On rejection, `addProvider` throws a `ConfigurationError` with a message
that names the rejected URL and the policy reason.

### Alternative IP spellings

Every textual form a resolver or attacker might use to spell a blocked address
is decoded before the policy check:

| Family | Forms decoded |
|---|---|
| IPv4 | decimal (`2130706433`), hex (`0x7f000001`, `7f000001`), octal (`0177.0.0.1`), abbreviated (`127.1`, `127.0.1`) |
| IPv4-mapped IPv6 | `::ffff:127.0.0.1`, `::ffff:7f00:1`, abbreviated `::ffff:127.1` |
| SIIT / IPv4-translated | `::ffff:0:127.0.0.1` (RFC 6052 §2.1) |
| NAT64 well-known | `64:ff9b::a9fe:a9fe` → `169.254.169.254` (RFC 6052 §2.2) |
| 6to4 | `2002:a9fe:a9fe::` → `169.254.169.254` (RFC 3056) |
| Teredo | `2001:0:...:80ff:0202` → `127.0.0.1`, store inverted (RFC 4380) |

The tunnel prefixes matter in practice: on a NAT64 or 6to4-capable network the
literal form reaches the embedded IPv4 address directly, with no DNS involved.
All of the above were reported and fixed during the v4 audit — NAT64/SIIT in
4.0.0, 6to4/Teredo in 4.0.2 — and now have regression tests.

## Per-provider opt-in: `allowInsecure`

For local development, Ollama, or a proxy that doesn't terminate TLS,
set `allowInsecure: true` on the provider:

```typescript
client.addProvider({
  name: "Ollama",
  baseUrl: "http://localhost:11434",
  authentication: { type: "none" },
  adapter: "ollama",
  allowInsecure: true, // required for http://
  models: [/* ... */],
});
```

With `allowInsecure: true`, local loopback targets are allowed (`localhost`,
`127.0.0.1`, and `[::1]`). Names under `.local` additionally require
`allowPrivateNetwork: true`; link-local and metadata addresses remain blocked
even when private-network access is enabled.

## Client-wide opt-in: `allowInsecureUrls`

To allow all providers to use `http://` without per-provider flags, set
`allowInsecureUrls: true` on the client:

```typescript
const client = new HilbrasClient({
  allowInsecureUrls: true,
});
```

## Private network access

Private network ranges (`10.*`, `172.16-31.*`, `192.168.*`) require an
additional opt-in beyond `allowInsecure`:

```typescript
const client = new HilbrasClient({
  allowInsecureUrls: true,
  allowPrivateNetwork: true, // additionally allows 10.*, 192.168.*, 172.16-31.*
});
```

The AWS instance metadata address (`169.254.169.254`) is *always* blocked
regardless of these flags.

## DNS rebinding and resolution-time checks

`validateBaseUrl()` inspects the URL *string*. A hostname that passes can still
resolve to a private address at connection time — the classic rebinding attack,
and the reason the string guard alone is not enough.

Three opt-in layers close that gap. Each is independent; pick the one that fits
your trust model.

### 1. Resolve before you register

`validateResolvedHostname()` resolves the hostname and checks **every** answer,
not just the first — an attacker publishing one public A record and one private
AAAA record gains nothing.

```typescript
import { validateBaseUrl, validateResolvedHostname } from "@hilbras/sdk";

const url = "https://tenant.example.com/v1";
if (validateBaseUrl(url).ok) {
  const dns = await validateResolvedHostname(new URL(url).hostname);
  if (!dns.ok) {
    console.error(`Rejected: ${dns.reason}`);
    // dns.blocked lists the offending addresses
  }
}
```

`client.addProviderFromCatalogStrict()` does both steps for catalog providers:

```typescript
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();
// Validates the URL, resolves it, checks every address, then registers.
const name = await client.addProviderFromCatalogStrict(
  "openai",
  "gpt-4o",
  process.env.OPENAI_API_KEY ?? "",
);
```

### 2. Pin at connect time

A preflight check still leaves a window: the attacker can answer with a public
address during validation and a private one milliseconds later. `PinnedDnsTransport`
validates the address Node is about to connect to, on every new socket, so a
rebinding answer is rejected before the connection is established.

```typescript
import { PinnedDnsTransport } from "@hilbras/sdk";

const transport = new PinnedDnsTransport({
  onBlocked: (host, address) => {
    console.warn(`DNS SSRF guard blocked ${host} -> ${address}`);
  },
});

// Drive it directly for tenant-supplied hosts:
const response = await transport.request("https://tenant.example.com/v1/chat", {
  method: "POST",
  body: JSON.stringify({ message: "hello" }),
});
```

It is Node-only and loads `node:dns`/`node:http` through dynamic imports, so
browser bundles are unaffected. Other runtimes keep using the default
`FetchTransport`.

### 3. Documented residual risk

If you use none of the above, resolution is your runtime's business: the SDK
checks the URL string and disables redirect following (`redirect: "error"`), so
a hostile endpoint cannot bounce you to `169.254.169.254`, but a hostname that
only resolves maliciously remains out of scope. Treat provider `baseUrl` values
from untrusted tenants as requiring layer 1 or 2.

## Programmatic validation

You can validate a URL before using it elsewhere with the exported
`validateBaseUrl` function:

```typescript
import { validateBaseUrl } from "@hilbras/sdk";

const result = validateBaseUrl("https://api.openai.com/v1");
if (result.ok) {
  // safe to use
} else {
  console.error(`Rejected: ${result.reason}`);
}
```

## Provider configuration exposure

`client.getProvider()` and `client.listProviders()` currently return
`ProviderConfig` objects for compatibility, including authentication and
custom-header values. Do not serialize these objects into browser state,
diagnostic endpoints, or logs. The SDK's defensive copies prevent later caller
mutation of registered providers, but they do not change the legacy getter
shape; a future release should add explicit redacted summary accessors.

## Error redaction in provider responses

`@hilbras/sdk` automatically redacts sensitive substrings from provider
error bodies before they reach your code. The redaction is applied inside
`ProviderRequestError` and covers:

- `sk-…`, `sk-proj-…`, `sk-ant-…` API key shapes
- `Bearer <token>` headers in any case
- JSON `"apiKey"`, `"api_key"`, `"token"`, `"secret"`, `"password"`,
  `"accessToken"`, `"authToken"` field values

This means the README's example pattern
`console.error(`HTTP ${err.status}: ${err.body}`)` is now safe — `err.body`
will not contain your API key even if the provider echoed it back in the
error response.

If you need to apply redaction to other text, `redact()` is also exported:

```typescript fragment
import { redact } from "@hilbras/sdk";
const safe = redact(userProvidedText);
```

## Authorization — v3.4.0

Control which providers, models, and tools each caller may use.

Authorization is enforced at the transport layer, so a denied request never
reaches a provider. Tool policy is a separate control enforced where tools
actually execute; see [Tool policy](#tool-policy).

### Defining roles

```typescript fragment
import { HilbrasClient, createRBACMiddleware } from "@hilbras/sdk";

const rbac = createRBACMiddleware(
  {
    roles: {
      viewer: {
        name: "viewer",
        allowedProviders: ["openai"],
        allowedModels: ["gpt-4o", "gpt-4o-mini"],
        maxTokensPerRequest: 4096,
        rateLimit: { maxRequests: 10, windowMs: 60_000 },
      },
      developer: {
        name: "developer",
        allowedProviders: ["openai", "anthropic"],
        // no model restriction
      },
      admin: { name: "admin" }, // no restrictions
    },
    defaultRole: "viewer",
  },
  (ctx) => extractUserIdFromRequest(ctx),
  {
    // Map the caller identity onto a role. Without this the middleware always
    // applies `defaultRole`, so per-user roles are not possible.
    resolveRole: (ctx) => roleForUser(extractUserIdFromRequest(ctx)),
    // Providers are identified from the request URL, because no adapter puts
    // `provider` in the request body.
    resolveProviderByUrl: (url) => providerNameForUrl(url),
  },
);

const client = new HilbrasClient({ middleware: rbac });
```

### Enforcement modes

`enforcement` controls what happens when a request context cannot be fully
resolved — no resolvable role, an unidentifiable provider, or a resolver that
throws.

| Situation | `"permissive"` (default) | `"strict"` |
|---|---|---|
| Resolved request that satisfies the role | allow | allow |
| Provider, model, or tool not permitted | `403` | `403` |
| Token or session budget exceeded | `403` | `403` |
| Rate limit exceeded | `429` + `Retry-After` | `429` + `Retry-After` |
| No role resolves | allow, diagnostic recorded | `403` |
| Provider cannot be identified | that check is skipped, diagnostic recorded | `403` |
| Role or request resolver throws | allow, diagnostic recorded | `403` |

`"permissive"` is the default so that adopting a policy never silently starts
rejecting traffic. Set `enforcement: "strict"` once the policy is known to
resolve correctly.

### Configuration wiring

A `rbac` block in client configuration is enforced automatically:

```typescript
const client = new HilbrasClient({
  config: {
    rbac: {
      roles: {
        viewer: {
          name: "viewer",
          allowedProviders: ["openai"],
          rateLimit: { maxRequests: 10, windowMs: 60_000 },
        },
      },
      defaultRole: "viewer",
    },
  },
  // Give the client an identity so per-user roles and per-role rate limits
  // can actually be applied.
  authorization: {
    resolveUserId: () => currentUserId(),
    resolveRole: (userId) => roleForUser(userId),
  },
});

client.getAuthorizationDiagnostics(); // redacted decision log, bounded
```

The client resolves provider identity from its own registry, so providers added
with `addProvider()` after construction are covered by the same policy.

Without `authorization.resolveUserId` the client has no notion of a caller. A
per-user role then cannot be selected and a `rateLimit` cannot be keyed, so the
SDK reports `RBAC_RATE_LIMIT_UNKEYED` on every request rather than implying a
limit is in force. Supply `resolveUserId` to make those controls work; supply
`resolveBudget` to attribute spend per role.

The identity is resolved once per request and shared between the user id and
role resolvers, so an expensive auth lookup is not repeated.

A malformed policy is rejected when the client is constructed rather than
degrading to "no restrictions":

```typescript
new HilbrasClient({
  config: { rbac: { roles: { v: { name: "v", allowedModels: "gpt-4o" } } } },
});
// ConfigurationError: rbac.roles.v.allowedModels must be an array of non-empty strings
```

### Session budgets

A role's `maxBudgetPerSession` is enforced against the client's session budget
tracker. That tracker is session-scoped rather than per-role, so with several
budgeted roles the same session total is compared against each role's ceiling.
For per-role attribution, supply `resolveBudget`:

```typescript fragment
createRBACMiddleware(config, getUserId, {
  resolveBudget: ({ roleName, userId }) => ({
    spent: myLedger.spentFor(roleName, userId),
  }),
});
```

When a role declares a budget and no `resolveBudget` is configured, the SDK
reports `RBAC_BUDGET_NOT_ENFORCED` rather than claiming the limit is enforced.

### Permission checks

You can also check permissions programmatically:

```typescript
import { checkPermission } from "@hilbras/sdk";

const result = checkPermission(
  { name: "viewer", allowedProviders: ["openai"] },
  "anthropic",  // provider
  "claude-3",   // model
);

if (!result.allowed) {
  console.error(result.reason); // Provider "anthropic" is not allowed for role "viewer"
}
```

A role with no declared restrictions allows everything. A role whose policy is
malformed denies, because an invalid policy must not be read as an absent one.

### Model pattern matching

Roles support wildcard patterns for model restrictions:

```typescript
{
  name: "restricted",
  allowedModels: ["gpt-*"],  // matches gpt-4o, gpt-4o-mini, etc.
}
```

### Tool policy

`allowedTools` and `deniedTools` are enforced by the client on every request and
by `ToolLoopAgent` before every tool execution. A deny-list always wins, and an
empty allow-list permits everything.

```typescript
const client = new HilbrasClient({
  config: { allowedTools: ["search", "fetch"], deniedTools: ["shell"] },
});

// A request that names a denied tool is rejected before any provider call.
await client.complete({ provider, model, messages, tools: [shellTool] });
// Error: Tool "shell" is denied by policy

// Reuse the same policy in an agent loop.
const agent = new ToolLoopAgent({
  provider, model,
  tools,
  toolPolicy: client.getToolPolicy(),
  llm,
});
```

For a per-user narrowing, intersect the two — `narrow` only ever removes
permissions:

```typescript
toolPolicy: client.getToolPolicy().narrow({ allowedTools: ["search"] });
```

A role may also declare `allowedTools` / `deniedTools`. Those apply when the
decision is made at the transport layer. Because tools run locally, a local tool
loop must apply the policy itself via `ToolLoopAgent`'s `toolPolicy`.

### Audit logging

Access-denied and rate-limit events are logged to the `AuditLogger` when one is
configured, attributed with the caller's user id and the role that was applied:

```typescript fragment
import { AuditLogger, createRBACMiddleware } from "@hilbras/sdk";

const auditLogger = new AuditLogger({ serviceName: "my-app" });
const rbac = createRBACMiddleware(config, getUserId, { auditLogger });

auditLogger.getByUser("user-42"); // includes RBAC denials for that caller
```

## Request signing — v3.4.0

`RequestSigner` produces an HMAC over a canonical representation of a request.

### Signature profiles

| | `v1` (opt-in, deprecated) | `v2` (default since v4.0) |
|---|---|---|
| Method, path, and configured headers | signed | signed |
| Request body | **not** bound | bound via `x-hilbras-content-digest` |
| Key id | not bound | bound |
| Nonce | none | bound via `x-hilbras-nonce` |
| `verify()` trusts a received digest header | yes | no — it recomputes from the body |

`v1` is frozen so existing verifiers keep working. It does not authenticate the
body, so a `v1` signature cannot detect a modified request body — which is why
v4 made `v2` the default. Set `profile: "v1"` explicitly if your verifier has
not been updated yet, and upgrade it.

```typescript
import { HilbrasClient, RequestSigner, signingMiddleware } from "@hilbras/sdk";

const signer = new RequestSigner({
  secret: process.env.GATEWAY_SECRET!,
  keyId: "key-2026-09",
  // v2 is the default in v4; stated here for clarity
  profile: "v2",
});

const client = new HilbrasClient({ middleware: signingMiddleware(signer) });
```

A body that cannot be read for signing — a `FormData` upload, for example — gets
no digest header rather than a digest of a placeholder, so an absent digest is
never mistaken for content binding.

### Portability: `signAsync()`

`sign()` uses `node:crypto`. `signAsync()` produces byte-identical signatures
over WebCrypto (`crypto.subtle`), so the same signer works in browsers, edge
workers, Bun and Deno. It falls back to the sync path when WebCrypto is absent.

```typescript
import { RequestSigner } from "@hilbras/sdk";

const signer = new RequestSigner({ secret: process.env.GATEWAY_SECRET!, keyId: "k1" });

const request = { method: "POST", body: JSON.stringify({ messages: [] }) };
const sync = signer.sign("https://api.example.com/v1/chat", request);
const portable = await signer.signAsync("https://api.example.com/v1/chat", request);

console.log(sync.signature === portable.signature); // true
```


### Replay protection

A signature proves authorship, not freshness. Neither profile provides replay
protection on its own; pair it with `ReplayGuard` or use `verifyFresh()`:

```typescript fragment
import { ReplayGuard } from "@hilbras/sdk";

const guard = new ReplayGuard({ maxAgeMs: 5 * 60_000, maxSkewMs: 30_000 });

// On the receiving side:
const verdict = signer.verifyFresh(url, { method, body, headers }, signature, { guard });
// { valid: false, reason: "signature has already been used" }
```

The guard enforces a signed-timestamp window and keeps a bounded FIFO cache of
seen signatures, so a long-lived process cannot grow without bound.

### Composing with retries

`composeMiddlewares` re-runs every downstream stage on each attempt, so a
signing stage placed after a retry stage signs each attempt with a fresh
timestamp and nonce:

```typescript
import {
  HilbrasClient,
  RequestSigner,
  composeMiddlewares,
  retryMiddleware,
  signingMiddleware,
} from "@hilbras/sdk";

const signer = new RequestSigner({
  secret: process.env.GATEWAY_SECRET!,
  keyId: "key-2026-09",
  profile: "v2",
});

const client = new HilbrasClient({
  middleware: composeMiddlewares(retryMiddleware(2), signingMiddleware(signer)),
});
```

## Route security — v3.5.0

The controls above protect the SDK core. The framework handler factories are a
separate trust boundary: they sit on a public HTTP route and turn a request body
into a provider call. v3.5.0 added three optional controls for that boundary.
**v4.0.0 changes the default for `trustClientFields` from `true` to `false` on
the Next.js handler family** — see the [migration notes](CHANGELOG.md).

| Control | Default | Protects |
|---------|---------|----------|
| `onRequest` | not set | Authentication and authorization. Runs after validation, before the provider call. |
| `trustClientFields` | `false` in v4 for all families (was `true` for Next.js in v3) | Stops a caller overriding the model, tools, steps or sampling you configured. |
| `limits` | generous defaults | Bounds body size, message and tool count, and `maxSteps` / `maxTokens` / `temperature`. |

```ts
import { createChatHandler } from "@hilbras/sdk/nextjs";
import { RequestValidationError } from "@hilbras/sdk";

export const { POST } = createChatHandler({
  provider: "openai",
  model: "gpt-4o",
  // Only the configured model and tools are reachable.
  trustClientFields: false,
  limits: { maxBodyBytes: 64 * 1024, maxMessages: 40, maxStepsClamp: 5 },
  onRequest: async ({ request }) => {
    if (request.headers.get("authorization") !== `Bearer ${process.env.SESSION}`) {
      throw new RequestValidationError("Unauthorized", undefined, 401);
    }
  },
  onError: (error, { phase }) => {
    // errorResponse withholds detail from the response body, so the log belongs here.
    console.error("chat route failed", { error, phase });
  },
});
```

A request rejected by `onRequest` never reaches a provider, so it costs nothing
upstream. `errorResponse` deliberately returns a generic 500 for anything that
is not a `RequestValidationError`, so an internal message, provider response
body, or key cannot leak through a public route — which is why `onError` exists.

### Browser-side inference

`@hilbras/sdk/react-client` holds a `HilbrasClient` and calls the provider from
the browser. An API key given to it, directly or through `HilbrasProvider`'s
`config`, is bundled into client-side JavaScript where anyone can read it.

For a public app use the route-based `@hilbras/sdk/react` `useChat` with
`createChatHandler` instead: the key stays on your server. The client-mode hooks
are appropriate for a trusted environment — an internal tool behind SSO, an
Electron app, or code that does not actually run in a browser.

### Ambient credentials are unavailable in browsers (v4.0)

A credential source of `{ type: "environment" }` is refused when the SDK detects
a browser or web-worker context. Bundlers routinely inline `process.env` at
build time, so an "environment" read in a browser bundle is a compiled-in
secret visible to every visitor — refusing is the only safe answer.

```typescript
import { hasAmbientEnvironment, isBrowserRuntime } from "@hilbras/sdk";

if (isBrowserRuntime()) {
  // Do not hold a provider key here; route the call through your backend.
  console.warn("provider calls must be proxied server-side");
}

if (hasAmbientEnvironment()) {
  // Safe: a real host runtime (Node, Bun, Deno) with a host process object.
}
```

Detection keys off `process.versions.node | bun | deno`, not `typeof navigator`
— Node 21 added a global `navigator`, and testing for it caused environment
credentials to be rejected on every modern Node server until 4.0.4. A bundler's
`process` shim defines `process.env` but no `process.versions`, so it is not
mistaken for a host.

jsdom and happy-dom run under Node, so SSR and test code still count as
server-side and keep reading the environment.

### Rate limiting

`hilbrasMiddleware` (from `@hilbras/sdk/nextjs/edge`) keys its bucket on the
client address. Set `trustProxy` to the number of proxies in front of your app:
`x-forwarded-for` is client-controllable at its left edge, and the default of `0`
trusts no entry and falls back to a single shared bucket. That under-serves
anonymous callers but cannot be defeated by omitting a header.

The counter is in-process by default, so behind multiple instances the effective
limit is `maxRequests × instances`. Pass a `store` to share it.

## Reporting security issues

Please report security issues privately via GitHub's
[security advisory](https://github.com/Hilbras/Hilbras-ai-sdk/security/advisories/new)
mechanism. Do not file public issues for undisclosed vulnerabilities.
