---
title: Multi-modal
description: Embeddings, image generation, video generation, speech synthesis, transcription and reranking through the same client and the same policy pipeline.
---

Six methods cover the non-chat paths. All of them take an explicit `provider`
and `model` — there is no routing for them — and all go through the same
retry, timeout and cost pipeline as `complete()`.

Validation happens before the adapter is reached, so a missing or wrongly typed
field raises `RequestValidationError` naming the field and what it expected,
instead of a `TypeError` from inside an adapter.

## Embeddings

```ts fragment
const { embeddings } = await client.embed({
  provider: "openai",
  model: "text-embedding-3-small",
  input: ["first document", "second document"],
  dimensions: 512,
});
```

`input` accepts a string or an array. `dimensions` is optional and only
supported by providers that allow truncation.

Providers with `embed`: `openai`, `voyageai`, `cohere`, `huggingface`,
`google-vertex`, `google-genai`.

## Image generation

```ts fragment
const image = await client.generateImage({
  provider: "openai",
  model: "dall-e-3",
  prompt: "A hexagon logo in warm gold on ink",
  n: 1,
  size: "1024x1024",
  quality: "hd",
  responseFormat: "url",
});
```

Providers with `generateImage`: `openai`, `google-genai`.

## Video generation

Video is the one asynchronous method: every provider that offers it returns a
job id and the clip arrives later, so `timeoutMs` covers the **whole job**, not
one request.

```ts fragment
const clip = await client.generateVideo({
  provider: "fal",
  model: "fal-ai/luma-dream-machine",
  prompt: "a gold hexagon rotating slowly on ink",
  durationSeconds: 5,
  aspectRatio: "16:9",
  timeoutMs: 300_000,
});

console.log(clip.url, clip.durationSeconds, clip.jobId);
```

The poll loop backs off from one second to a fifteen-second ceiling, so a long
clip does not become hundreds of status requests. It ends in one of three ways:

| Outcome | What happens |
|---|---|
| `COMPLETED` | the result URL is fetched and returned |
| a terminal failure status | `JobFailedError` carrying the provider's own message |
| the deadline passes | `JobTimeoutError` |

An **unknown** status is neither success nor failure: the loop keeps polling, so
a status the provider adds later delays the call rather than returning an empty
result. A `COMPLETED` job with no video URL is an error, not an empty result.

`clip.jobId` is the provider's id, so it can be logged or reconciled against the
provider's dashboard.

Providers with `generateVideo`: `fal`.

## Speech synthesis

```ts fragment
const speech = await client.generateSpeech({
  provider: "elevenlabs",
  model: "eleven_multilingual_v2",
  input: "The engine is running.",
  voice: "alloy",
  responseFormat: "mp3",
});
```

`voice` is required. Providers with `generateSpeech`: `openai`, `elevenlabs`.

## Transcription

```ts fragment
const transcript = await client.transcribe({
  provider: "deepgram",
  model: "nova-2",
  file: audioBytes,
  language: "en",
  responseFormat: "json",
});
```

`file` accepts a `File`, a `Blob` or a `Uint8Array`. Providers with
`transcribe`: `openai` (Whisper), `deepgram`, `google-genai`, `elevenlabs`.

## Reranking

```ts fragment
const ranked = await client.rerank({
  provider: "cohere-rerank",
  model: "rerank-v3.5",
  query: "how do I rotate a key",
  documents: candidates,
  topN: 5,
});
```

Providers with `rerank`: `cohere`, `cohere-rerank`, `voyageai`.

## What the error looks like when a provider cannot do it

Asking a chat-only provider for an embedding is a `ConfigurationError` that
lists the providers that can, rather than a 404 from the provider:

```text
Provider "groq" does not support embeddings
Providers supporting embeddings: openai, voyageai, cohere, huggingface,
google-vertex, google-genai
```

## Cost

A call under a configured budget **reserves before it runs** and releases on
failure — the same guarantee as `complete`. The price table carries per-token and
per-unit rates, so a per-image model is priced per image rather than looking
free:

| Call | Reserved |
|---|---|
| `embed`, `rerank` | token estimate, settled at the reported usage |
| `generateImage` | `n` × the per-image price |
| `generateSpeech` | the character count × the per-character price |
| `transcribe` | one second, since the audio duration is unknown until the file is read |

An unknown per-unit count reserves **one unit**, never zero — a transcription
whose duration you have not measured still costs the budget something rather than
appearing free.
