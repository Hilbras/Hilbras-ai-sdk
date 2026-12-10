---
title: Migration
description: Move from the Vercel AI SDK or from a pre-4.2 Hilbras release.
---

## From `@hilbras/sdk` < 4.2

The root entry is now edge-safe. Move Node-only imports:

```ts
// before
import { loadConfig, RequestSigner } from "@hilbras/sdk";

// after
import { loadConfig, RequestSigner } from "@hilbras/sdk/node";
```

Browser and edge code can use the new `WebCryptoRequestSigner` from the root:

```ts
import { WebCryptoRequestSigner } from "@hilbras/sdk";

const signer = new WebCryptoRequestSigner({ secret: process.env.SIGNING_SECRET! });
const signed = await signer.sign(url, { method: "POST", body });
```

`OpenTelemetryExporter` also moved to `@hilbras/sdk/node`.

## From the Vercel AI SDK

Keep your `LanguageModelV4` provider and wrap it in the opposite direction:

```ts
import { createAiSdkProvider } from "@hilbras/ai-bridge";

const provider = createAiSdkProvider(openai("gpt-4.1-mini"));
client.addProvider(provider);
```

To keep `ai` calls and add Hilbras policies:

```ts
import { wrapLanguageModel } from "ai";
import { createHilbrasMiddleware } from "@hilbras/ai-middleware";

const model = wrapLanguageModel({
  model: openai("gpt-4.1-mini"),
  middleware: createHilbrasMiddleware({ workspaceId, timeoutMs: 30_000 }),
});
```
