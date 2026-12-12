---
title: FAQ and limits
description: Which providers actually work, what the budget cannot bound, whether the console is hosted, and the limits we would rather state than have you discover.
---

Short answers with links to whatever substantiates them. Where the answer is "we
have not verified that", it says so.

## Do all 28 providers work?

**Unknown, per provider — and the matrix says which.** Every adapter is tested
against a mocked fetch, which proves the URL, auth scheme and body it builds. It
does not prove the provider accepts them. The
[verification matrix](/docs/providers-verified/) is generated from a live
conformance suite: a provider is marked `verified` only because a real call passed,
with the date. Today that count is at the top of that page, and it is low.

If you need certainty before adopting, run the suite yourself with your own key:

```bash
export OPENAI_API_KEY=sk-...
pnpm --filter @hilbras/sdk test:live
```

## Can a budget overshoot?

**Yes, by one call.** A request reserves its estimate and settles at the measured
cost, so a provider reporting more usage than predicted settles above it. The
overshoot is recorded honestly, and the *next* call is refused. `maxTokens` bounds
the estimate, not the bill. See [what the budget bounds](/docs/guides/concepts/#what-the-budget-does-and-does-not-bound).

If you need a hard ceiling, set `perRequestBudget` and a realistic `maxTokens`.

## Which providers can a budget see at all?

All of them — but an **unpriced** model is refused rather than run free. That is
deliberate: a budget that cannot price a call cannot bound it. The catalog's
pricing covers the chat models; the five 5.3 additions have no price row yet, so
under a budget they are refused until one is added.

Per-unit calls — image, speech, transcription, video — carry their own price unit
(`image`, `character`, `second`, `clip`), and an unknown count reserves one unit
rather than zero.

## Is the console hosted?

**No.** `@hilbras/console` builds, and its signup → API key → `/v1` chain is
verified end to end against Postgres, but no `hilbras-console` deployment exists
and `console.hilbras.com` is not in DNS. The
[deploy runbook](https://github.com/Hilbras/Hilbras-ai-sdk/blob/main/docs/runbooks/deploy.md)
lists what provisioning needs.

## Does it work on edge runtimes?

**Yes, the root entry does.** `check:edge` fails CI if a static `node:` import
becomes reachable from `dist/index.js`, and the root entry is 111 KB gzip with no
runtime dependencies.

The exception is anything in `@hilbras/sdk/node` — `loadConfig`, the synchronous
`RequestSigner`, the OTel exporter. On an edge runtime use
`WebCryptoRequestSigner` from the root instead.

## Can I use Zod, Valibot or ArkType?

**All three.** `standardSchema()` accepts any Standard Schema v1 implementation.
`zodSchema()` stays for Zod's own shape, and `jsonSchema()` for a raw document.
Valibot could not be used at all before 5.3 — it has no `safeParse`. See
[structured output](/docs/guides/concepts/#any-schema-library).

## Does it replace the Vercel AI SDK?

**No — it connects to it.** [`@hilbras/ai-bridge`](/docs/guides/bridge/) puts an
AI SDK provider inside the engine; `@hilbras/ai-middleware` puts engine policies
inside `ai`. The two point opposite ways.

## Video generation is a job, not a call — is that handled?

Yes. `generateVideo` submits, polls with backoff up to a 15-second ceiling, and
reads the result, with a deadline covering the whole job. An **unknown** status
keeps polling rather than returning an empty result, and a completed job with no
video URL is an error.
See [video generation](/docs/guides/multi-modal/#video-generation).

## What is not verified at all?

- **No provider call has ever been made by a release.** Every claim about a
  provider rests on the request its adapter builds.
- **Streaming fixtures exist for OpenAI and Anthropic.** Other adapters' stream
  parsing is unit-tested against hand-written frames.
- **The console has never run under real traffic.** Its rate limiter, RBAC and
  budget rows are tested locally.
- **`generateVideo` has never polled a real job.** The adapter follows the
  provider's published shape and is covered by tests; no live call is recorded.

## Related

- [Provider verification](/docs/providers-verified/) — the generated matrix.
- [Errors](/docs/errors/) — every error class and where it is raised.
- [Changelog](/docs/changelog/) — every release, newest first.
