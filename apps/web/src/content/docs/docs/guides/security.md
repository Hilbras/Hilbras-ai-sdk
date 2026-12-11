---
title: Security
description: The SSRF guard, DNS pinning, RBAC with deny-by-default, tool policy, PII redaction and the audit log — and what each one does not cover.
---

The defaults are the point: these protections are on unless you explicitly turn
them off, and each has a documented failure mode rather than a silent fallback.

## SSRF guard

Every provider base URL is validated before it is registered and again at
connect time.

Rejected by default:

- `http://` — an https URL is required unless `allowInsecure` is set per
  provider or `allowInsecureUrls` on the client.
- Loopback (`127.0.0.0/8`, `::1`), `.local`, and private ranges (`10/8`,
  `172.16/12`, `192.168/16`).
- Cloud metadata endpoints.
- IPv4 addresses embedded in IPv6, including `64:ff9b::/96` (NAT64),
  `::ffff:0:0/96` (SIIT), `2002::/16` (6to4), Teredo, and ISATAP — the bypasses
  that made earlier releases unsafe.

```ts
const client = new HilbrasClient({
  allowInsecureUrls: true,
  allowPrivateNetwork: true,
});
```

Those two flags are separate on purpose: allowing a local Ollama does not
automatically allow a private production network.

### DNS rebinding

A preflight DNS check alone leaves a window where the record changes between
the check and the connection. `PinnedDnsTransport` closes it by resolving once
and connecting to the checked address:

```ts fragment
import { PinnedDnsTransport } from "@hilbras/sdk";

const client = new HilbrasClient({
  transport: new PinnedDnsTransport(),
});
```

## RBAC

`config.rbac` defines roles, and the authorization middleware enforces them.
The default is deny: an unresolved role, a prototype-chain role name such as
`__proto__`, or a provider identity supplied in the request body does not grant
access.

```ts fragment
const client = new HilbrasClient({
  config: {
    rbac: {
      roles: { viewer: { tools: { allowed: [] } }, operator: { tools: { allowed: ["*"] } } },
      defaultRole: "viewer",
    },
  },
  authorization: {
    resolveUserId: () => currentUserId(),
    resolveRole: (userId) => roleForUser(userId),
  },
});
```

Without `resolveUserId` the client has no notion of a caller, so it reports
`RBAC_RATE_LIMIT_UNKEYED` instead of claiming to enforce a per-role limit it
cannot key.

## Tool policy

`allowedTools` and `deniedTools` are enforced on every path that can run a
tool — `complete()`, `stream()`, `streamText()`. A denied tool is rejected
before the provider sees its schema, and `streamText()` refuses to execute a
tool name that is not in the allowlist even if the model emits it.

## PII redaction and the audit log

- `redactPii` and `detectPii` find emails, card numbers, and other configured
  patterns.
- `AuditLogger` writes an entry per category with a retention policy, and
  redacts credentials **before** writing.
- `registerKnownSecret` means a credential registered by a provider is redacted
  from logs and error messages by value, not only by key name.

## Rate limiting

`RateLimiter` and `RateLimiterRegistry` provide token-bucket limiting; the
console uses a Postgres-backed limiter so the limit survives across processes.
The response carries `Retry-After`.

## Transport middleware

Middleware wraps the transport, so it sees every request:

```ts fragment
import { authMiddleware, composeMiddlewares, loggingMiddleware } from "@hilbras/sdk";

const client = new HilbrasClient({
  middleware: composeMiddlewares(
    authMiddleware(() => process.env.API_KEY!),
    loggingMiddleware(),
  ),
});
```

`composeMiddlewares` runs them in order. `authMiddleware`, `loggingMiddleware`,
`retryMiddleware`, `rateLimitMiddleware` and `cacheMiddleware` ship with the
package.

## What is not covered

- The guard validates the **provider endpoint**, not the URL a provider asks
  you to fetch on its behalf.
- Redaction is pattern- and value-based; it is not a guarantee that a novel
  secret shape is caught.
- The console is not deployed, so its rate limiting and RBAC are verified
  locally rather than under real traffic.
