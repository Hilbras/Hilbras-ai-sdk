---
"@hilbras/sdk": minor
---

Make the root entry edge-safe. `loadConfig`, the synchronous `RequestSigner`, and
`OpenTelemetryExporter` now live in `@hilbras/sdk/node`; the root adds
`WebCryptoRequestSigner`, Bedrock SigV4 runs on WebCrypto, and the package ships
`@hilbras/ai-bridge` and `@hilbras/ai-middleware` for the Vercel AI SDK.
