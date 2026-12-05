# ADR-0005: Edge-safe entry points

- Status: Accepted
- Date: 2026-12-05

## Context

`@hilbras/sdk` supports Node, browsers, Bun, Deno, and edge runtimes. The v4.1.0 root barrel imported `node:fs`, `node:crypto`, and `node:module`, which makes the root unusable in edge and browser bundles. Some Node-only features are still required for server users.

## Decision

- The root entry `@hilbras/sdk` contains **no static `node:` imports**.
- Node-only APIs live in `@hilbras/sdk/node`:
  - `loadConfig()` (reads files with `node:fs`)
  - `RequestSigner`, `signingMiddleware` (sync path uses `node:crypto`)
  - `OpenTelemetryExporter` (loads optional peers with `node:module`)
- Optional Node transports (`FetchTransport` DNS pinning) use **guarded dynamic imports** and fall back when unavailable. Static imports are forbidden; dynamic imports are allowed only behind a runtime capability check.
- Bedrock SigV4 uses **WebCrypto** (`crypto.subtle`) and is part of the edge-safe root.
- The root exports `WebCryptoRequestSigner` for browser, edge, Bun, and Deno request signing. The synchronous `RequestSigner` stays in `./node`.
- `tools/check-edge.mjs` walks the built root graph and fails on any **static** `node:` specifier. It runs in `check:package` and CI.

## Consequences

- Server code that imported `loadConfig`, `RequestSigner`, or `OpenTelemetryExporter` from the root must move to `@hilbras/sdk/node`.
- The `./config` subpath stays edge-safe; `loadConfig` is exported only from `./node`.
- Request signing is available in both runtimes: `WebCryptoRequestSigner` from the root and the synchronous `RequestSigner` from `./node`. Their outputs are covered by an equivalence test.
- The edge check is static-only; dynamic imports can still fail at runtime in a runtime that lacks the capability, which is why they remain guarded.

## Alternatives considered

- **Keep the root Node-only:** simplest, but loses browsers and edge runtimes.
- **Remove Node-only features entirely:** breaks existing server users.
- **Separate packages per runtime:** maximum isolation, disproportionate release and versioning overhead at this size.
