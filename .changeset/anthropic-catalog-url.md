---
"@hilbras/sdk": patch
---

Fix the Anthropic connection for catalog-registered providers and return complete text.

- `addProviderFromCatalog("anthropic", …)` used `https://api.anthropic.com` as the
  base URL while the adapter appends only `/messages`, so requests went to
  `/messages` instead of `/v1/messages` and failed. The catalog now ends with
  `/v1`.
- Non-streaming completions returned only the first text block; text blocks are
  now concatenated in order, matching the stream path.
- Added a local HTTP test that exercises the real request path, headers, body
  mapping, usage reporting, and multi-block text assembly.
