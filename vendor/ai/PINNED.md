# Vendored Vercel AI SDK subset

- Source: `https://github.com/vercel/ai`
- Commit: `768cd3ac4d` (2026-12-04, `ai@7.1.1`)
- License: Apache-2.0; see `LICENSE` in this directory.

## Imported

- `packages/provider` — `@ai-sdk/provider` (LanguageModelV4 types)
- `packages/provider-utils` — `@ai-sdk/provider-utils`
- `tools/tsconfig` — `@vercel/ai-tsconfig`
- `tools/tsdown-config` — `@vercel/ai-tsdown-config`

## Modifications from upstream

- Tests, vitest configs, `turbo.json`, changelogs, and docs are not copied.
- Runtime source is unchanged.
- Dev dependencies are trimmed to what the build needs.
- `@ai-sdk/provider-utils`'s `./test` export and test build entry are removed
  because the test package is not vendored.
- Build uses the workspace TypeScript 6.0.2 (`tsc6`), matching upstream.

## Not yet vendored

`ai`, `gateway`, `openai`, `anthropic`, `google`, `openai-compatible`, `react`.
These arrive in M2.1 once the bridge and middleware contracts settle.
