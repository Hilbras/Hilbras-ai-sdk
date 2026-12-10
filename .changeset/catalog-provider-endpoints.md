---
"@hilbras/sdk": minor
---

Make every catalog provider addressable and fix provider endpoints.

Found by an independent review of the published 5.0.1 that registered each
catalog provider and captured the request it produced. Twelve of seventeen
providers could not complete a request; these are the fixes.

- **Catalog ids are the registry key.** `addProviderFromCatalog("google-genai", …)`
  registered the display name (`Google Gemini`), so the call that follows —
  `complete({ provider: "google-genai" })` — failed with
  `ProviderNotFoundError`. Providers now register under their catalog id, the
  display name is kept as `ProviderConfig.label`, and lookup accepts the id, the
  label, or a case variant. The "Available catalog providers" hint is generated
  from the catalog instead of a hand-maintained list that named a nonexistent
  provider and missed four real ones.
- **No duplicated version segment.** Cohere posted to `/v2/v2/chat`, Voyage AI
  embedded at `/v1/v1/embeddings`, and Hugging Face chat went to
  `/v1/models/<model>/v1/chat/completions`. A shared `providerUrl` helper makes
  the version segment idempotent; the catalog base URL or the adapter may name
  it, and it is emitted once.
- **Gemini uses the documented API shape.** The catalog base URL now ends in
  `/v1beta`, and the adapter authenticates with `x-goog-api-key` instead of a
  bearer token.
- **Per-account endpoints fail loudly instead of registering a placeholder.**
  Azure (`your-resource.openai.azure.com`) and Vertex AI (`{region}`/`{project}`
  template) now throw a configuration error naming the exact call to use, and
  `addProviderFromCatalog` accepts `{ baseUrl, allowInsecure, extraHeaders }`.
  Local Ollama needs `{ allowInsecure: true }` and says so in the error.
- **Docs:** the README states the real Node minimum (22.13), documents the four
  providers that need a host or opt-in, and corrects the provider count and
  feature table.
- Regression tests assert the exact URL and headers for every catalog provider,
  plus back-compat lookups by display name, and a prompt whose estimate alone
  exceeds the budget is refused with zero network calls.
