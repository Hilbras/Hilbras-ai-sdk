---
"@hilbras/sdk": minor
---

Honour per-account provider settings and validate requests before they reach an adapter.

Follow-up to an independent review of 5.1.0 that installed the published package and
captured each request with a mocked fetch. Items 1-8 of that review:

- **Unlisted model ids are accepted.** Ollama users pull their own models and
  Hugging Face users choose their own repositories, so their ids are never in the
  catalog. `addProviderFromCatalog(..., { allowUnknownModel: true })` registers
  any id, with optional `contextWindow`, `maxOutput`, and `capabilities`. The
  error for an unlisted id now names that option.
- **Hugging Face uses its documented router.**
  `https://router.huggingface.co/v1/chat/completions` with the model in the body;
  the old per-model path under `api-inference.huggingface.co` does not serve chat
  completions. A custom base URL keeps the per-model path for dedicated
  Inference Endpoints.
- **Bedrock substitutes the region.** The catalog host is
  `https://bedrock-runtime.{region}.amazonaws.com`; the helper now fills it from
  `{ region }` or `x-aws-region` and refuses to register a URL that still
  contains braces.
- **Vertex requires a project.** A base URL without
  `/v1/projects/<project>/locations/<location>` no longer produces
  `/projects//locations/...`; it is rejected with the expected shape.
- **Azure deployment and api-version are configurable.** Both flow through the
  catalog options, and an explicitly configured deployment is authoritative over
  the request model at every call site (chat, embed, images, speech,
  transcription). Without one, the per-call model remains the deployment.
- **Every shipped service adapter has a catalog entry.** `mistral`, `cerebras`,
  `deepinfra`, `perplexity`, and `cohere-rerank` are addressable by id;
  `openai-compatible` stays manual-only because it needs a caller-supplied
  endpoint.
- **Multi-modal calls validate required fields.** `transcribe`, `embed`,
  `generateImage`, `generateSpeech`, and `rerank` throw `RequestValidationError`
  naming the field and the expected type, instead of a raw `TypeError` from
  inside an adapter.
- **`addProvider` validates what it needs.** A config missing `name`, `adapter`,
  `baseUrl`, or `models` reports every missing key, and a missing adapter lists
  the registered ones, instead of `No adapter registered for "undefined"`.

Tests: `tests/catalog-open-items.test.ts` (19 tests) and 33 catalog-matrix
assertions cover each item; the full suite is 2,267 tests.
