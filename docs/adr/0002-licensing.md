# ADR-0002: Licensing and upstream vendoring

- Status: Accepted
- Date: 2026-12-05

## Context

`@hilbras/sdk` is MIT. The Vercel AI SDK snapshot is Apache-2.0 with Vercel copyright. The rebuild imports a subset of the upstream source and may redistribute it under the Hilbras name.

## Decision

- Keep the SDK and all original Hilbras code under **MIT**.
- Import the upstream subset as a **filtered copy** under `vendor/ai/` at a pinned commit. A full subtree would bring 128 MB and 89 packages; `vendor/ai/PINNED.md` records the commit and every modification.
- Preserve `LICENSE` and copyright headers in vendored paths; add a `NOTICE` describing the origin, the pinned commit, and the modifications.
- Publish vendored code under `@hilbras/*` names only where needed; never use Vercel or AI SDK marks as product names.
- Lean subset: `provider` and `provider-utils` land first for the bridge; `ai`, `gateway`, `openai`, `anthropic`, `google`, `openai-compatible`, and `react` follow in M2.1.
- The rest of the upstream repo (harnesses, workflow, sandbox, code-mode, MCP, TUI, examples, docs app) is not vendored.

## Consequences

- The repository carries two licenses: MIT for `packages/`, Apache-2.0 for `vendor/ai/`. Root `LICENSE` documents the split.
- Upstream upgrades are explicit: a monthly window, a pinned SHA, and a contract test run.
- Rebranding is permitted, but attribution and change notices are mandatory.
- A legal review is required before the first public npm release that includes vendored code.

## Alternatives considered

- **Consume `ai` from npm:** no attribution work, but no ability to patch provider internals.
- **Fork the full repository:** maximum control, disproportionate maintenance and 506 MB of history.
- **Clean-room reimplementation:** cleanest licensing, but months of work and permanent parity chase.
