---
title: Migration
description: Move from the Vercel AI SDK or from a pre-4.2 Hilbras release.
---

## From `@hilbras/sdk` < 4.2

The root entry is now edge-safe. Move Node-only imports:

```ts fragment
// before
import { loadConfig, RequestSigner } from "@hilbras/sdk";

// after
import { loadConfig, RequestSigner } from "@hilbras/sdk/node";
```

The `fragment` tag above tells the documentation example guard to skip this
block: it deliberately shows an import that no longer compiles.

Browser and edge code can use the new `WebCryptoRequestSigner` from the root:

```ts
import { WebCryptoRequestSigner } from "@hilbras/sdk";

const signer = new WebCryptoRequestSigner({ secret: process.env.SIGNING_SECRET! });
const signed = await signer.sign("https://api.example.com/v1/chat/completions", {
  method: "POST",
  body: JSON.stringify({ model: "gpt-4.1-mini" }),
});
```

`OpenTelemetryExporter` also moved to `@hilbras/sdk/node`.

## From the Vercel AI SDK

Keep your `LanguageModelV4` provider and wrap it in the opposite direction:

```ts fragment
import { createAiSdkProvider } from "@hilbras/ai-bridge";

// `openai` comes from @ai-sdk/openai and `client` is the HilbrasClient you
// already created; both are shown here so the snippet compiles on its own.
declare const openai: (model: string) => Parameters<typeof createAiSdkProvider>[0];
declare const client: { addProvider: (p: unknown) => void };

const provider = createAiSdkProvider(openai("gpt-4.1-mini"));
client.addProvider(provider);
```

To keep `ai` calls and add Hilbras policies:

```ts fragment
import { wrapLanguageModel } from "ai";
import { createHilbrasMiddleware } from "@hilbras/ai-middleware";

declare const openai: (model: string) => unknown;
declare const workspaceId: string;

const model = wrapLanguageModel({
  model: openai("gpt-4.1-mini"),
  middleware: createHilbrasMiddleware({ workspaceId, timeoutMs: 30_000 }),
});
```
