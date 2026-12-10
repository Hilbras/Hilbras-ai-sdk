---
title: Providers
description: Connect a provider through the engine or through the Vercel AI SDK bridge.
---

## Built-in adapters

The engine ships HTTP adapters for OpenAI, Anthropic, Google, Azure, Bedrock,
Groq, Mistral, Cohere, DeepSeek, xAI, and OpenAI-compatible endpoints.

```ts
const client = new HilbrasClient();
client.addProviderFromCatalog("anthropic", "claude-sonnet-4-5", process.env.ANTHROPIC_API_KEY!);
```

## Vercel AI SDK providers

`@hilbras/ai-bridge` turns any `LanguageModelV4` into an engine provider:

```ts fragment
import { createAiSdkProvider } from "@hilbras/ai-bridge";
import { openai } from "@ai-sdk/openai";

// `client` is your HilbrasClient instance.
client.addProvider(createAiSdkProvider(openai("gpt-4.1-mini")));
```

That snippet needs `@ai-sdk/openai` installed; the bridge package carries the
`LanguageModelV4` contract, not the provider packages.

The reverse direction is `createHilbrasMiddleware` from `@hilbras/ai-middleware`,
which plugs budgets, timeouts, and usage reporting into `wrapLanguageModel`.
