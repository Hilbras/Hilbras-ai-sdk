# ADR-0003: Bridge contract

- Status: Accepted
- Date: 2026-12-05

## Context

The Hilbras engine exposes `AIProvider` (`stream`/`complete`). The Vercel AI SDK exposes `LanguageModelV4` (`doStream`/`doGenerate`) with typed stream parts, provider metadata, warnings, and provider-specific options. The two shapes cannot be mapped ad hoc without losing information.

## Decision

Define one internal normalised event model and map both sides into it:

```
text-delta | reasoning-delta | tool-input-start | tool-call | tool-result
source | file | data | error | finish | usage
```

- **Inbound bridge:** `createAiSdkProvider(model: LanguageModelV4): AIProvider` maps `doGenerate`/`doStream` into the normalised model.
- **Outbound middleware:** `withHilbrasPolicies(model, options)` wraps an `ai` model so Hilbras policies run before the provider call.
- Preserve provider metadata where the target shape allows it; otherwise expose it on a documented `providerMetadata` field.
- Keep the mapping in one module, covered by golden fixtures for OpenAI, Anthropic, Google, and OpenAI-compatible.
- Version the contract with the engine major version; additive fields only within a major.

## Consequences

- Every adapter and bridge shares one translation layer; fewer duplicated edge cases.
- Contract tests become the gate for upstream upgrades.
- Some provider-specific options remain passthrough-only until a typed mapping exists.
- The bridge can ship before full parity; unsupported parts fail loudly rather than silently.

## Alternatives considered

- **Adopt `LanguageModelV4` as the engine contract:** maximum compatibility, but couples the zero-dependency engine to upstream types and releases.
- **Adopt `AIProvider` in the middleware only:** loses stream detail and metadata.
- **Two independent translators:** faster initially, guaranteed drift.
