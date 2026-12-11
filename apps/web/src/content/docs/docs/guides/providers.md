---
title: Providers
description: All 22 catalog providers with their real endpoints, environment variables and model ids, plus the account-specific cases (Azure, Bedrock, Vertex, Ollama) and the Vercel AI SDK bridge.
---

Every provider below is addressable by its catalog id. The catalog carries the
base URL, the auth scheme, the default environment variable and the model list,
so `addProviderFromCatalog` needs nothing else for most of them.

```ts
client.addProviderFromCatalog(providerId, modelId, apiKey);
```

## The catalog

| Id | Provider | Endpoint | Env variable | Models |
|---|---|---|---|---|
| `openai` | OpenAI | `https://api.openai.com/v1` | `OPENAI_API_KEY` | 18 |
| `anthropic` | Anthropic | `https://api.anthropic.com/v1` | `ANTHROPIC_API_KEY` | 6 |
| `google-genai` | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `GOOGLE_API_KEY` | 8 |
| `azure` | Azure OpenAI | `https://your-resource.openai.azure.com` | `AZURE_OPENAI_API_KEY` | 5 |
| `groq` | Groq | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` | 6 |
| `bedrock` | AWS Bedrock | `https://bedrock-runtime.{region}.amazonaws.com` | `AWS_BEARER_TOKEN_BEDROCK` | 9 |
| `google-vertex` | Google Vertex AI | `https://{region}-aiplatform.googleapis.com` | `GOOGLE_APPLICATION_CREDENTIALS` | 6 |
| `huggingface` | Hugging Face Inference | `https://router.huggingface.co/v1` | `HF_TOKEN` | 7 |
| `deepseek` | DeepSeek | `https://api.deepseek.com/v1` | `DEEPSEEK_API_KEY` | 3 |
| `xai` | xAI (Grok) | `https://api.x.ai/v1` | `XAI_API_KEY` | 4 |
| `together` | Together AI | `https://api.together.xyz/v1` | `TOGETHER_API_KEY` | 5 |
| `fireworks` | Fireworks | `https://api.fireworks.ai/inference/v1` | `FIREWORKS_API_KEY` | 3 |
| `cohere` | Cohere | `https://api.cohere.com` | `COHERE_API_KEY` | 7 |
| `ollama` | Ollama (Local) | `http://localhost:11434/v1` | — | 6 |
| `mistral` | Mistral AI | `https://api.mistral.ai/v1` | `MISTRAL_API_KEY` | 2 |
| `cerebras` | Cerebras | `https://api.cerebras.ai/v1` | `CEREBRAS_API_KEY` | 1 |
| `deepinfra` | DeepInfra | `https://api.deepinfra.com/v1/openai` | `DEEPINFRA_API_KEY` | 1 |
| `perplexity` | Perplexity | `https://api.perplexity.ai` | `PERPLEXITY_API_KEY` | 1 |
| `cohere-rerank` | Cohere Rerank | `https://api.cohere.com` | `COHERE_API_KEY` | 1 |
| `voyageai` | Voyage AI | `https://api.voyageai.com/v1` | `VOYAGE_API_KEY` | 4 |
| `deepgram` | Deepgram | `https://api.deepgram.com/v1` | `DEEPGRAM_API_KEY` | 3 |
| `elevenlabs` | ElevenLabs | `https://api.elevenlabs.io/v1` | `ELEVENLABS_API_KEY` | 4 |
| `alibaba` | Alibaba (Qwen) | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | `ALIBABA_API_KEY` | 2 |
| `baseten` | Baseten | `https://inference.baseten.co/v1` | `BASETEN_API_KEY` | 1 |
| `gmicloud` | GMI Cloud | `https://api.gmi-serving.com/v1` | `GMI_API_KEY` | 2 |
| `moonshotai` | Moonshot AI (Kimi) | `https://api.moonshot.ai/v1` | `MOONSHOT_API_KEY` | 2 |
| `zai` | Z.ai (GLM) | `https://api.z.ai/api/paas/v4` | `ZAI_API_KEY` | 2 |
| `fal` | fal.ai (video) | `https://queue.fal.run` | `FAL_KEY` | 2 |

Four of those are not chat providers. `cohere-rerank` and `voyageai` serve
`rerank()` and `embed()`; `deepgram` and `elevenlabs` serve `transcribe()` and
`generateSpeech()`.

## Providers that need your own host

These four cannot work from the catalog values alone, so the helper asks for
what only you have, and says which option is missing rather than registering a
provider that will fail at the first call.

### Azure OpenAI

```ts
client.addProviderFromCatalog("azure", "gpt-6-astra", process.env.AZURE_OPENAI_API_KEY!, {
  baseUrl: "https://my-resource.openai.azure.com",
  deployment: "prod-gpt6",
  apiVersion: "2026-01-01",
});
```

`baseUrl` is your resource host, `deployment` the deployment name when it
differs from the model id, and `apiVersion` the query value.

### AWS Bedrock

```ts
client.addProviderFromCatalog("bedrock", "anthropic.claude-fable-5-1", token, {
  region: "eu-central-1",
});
```

The catalog endpoint is templated with `{region}`; the helper throws if the
region is missing. Bedrock also accepts SigV4 material through `extraHeaders`.

### Google Vertex AI

```ts
client.addProviderFromCatalog("google-vertex", "google/gemini-3.8-flash", token, {
  baseUrl: "https://europe-west4-aiplatform.googleapis.com",
});
```

The project is part of the request path, so it must be supplied.

### Ollama

```ts
client.addProviderFromCatalog("ollama", "my-model:7b", "", {
  allowInsecure: true,
  allowUnknownModel: true,
});
```

Two opt-ins are required. `allowInsecure` because the endpoint is `http://` on
loopback, which the SSRF guard rejects by default; `allowUnknownModel` because
models you pulled are not in the catalog, so the id you pass is not in any list.

## Models you pulled or picked yourself

Ollama and Hugging Face users choose their own model ids. Pass
`allowUnknownModel: true` and the id is registered with default capabilities;
`contextWindow`, `maxOutput` and `capabilities` let you describe it accurately:

```ts
client.addProviderFromCatalog("huggingface", "org/private-model", token, {
  allowUnknownModel: true,
  contextWindow: 32_000,
  maxOutput: 4_000,
  capabilities: ["streaming", "tools"],
});
```

## Anything else

A proxy, a dedicated endpoint or a bespoke adapter is `addProvider`:

```ts
client.addProvider({
  name: "internal-gateway",
  adapter: "openai-compatible",
  baseUrl: "https://gateway.internal/v1",
  authentication: { type: "bearer", apiKey: process.env.GATEWAY_KEY! },
  models: [{ id: "house-model", name: "House model", contextWindow: 128_000, maxOutput: 4_096 }],
});
```

`addProvider` validates that `name`, `adapter`, `baseUrl` and `models` are
present and lists every missing key at once.

## Vercel AI SDK providers

`@hilbras/ai-bridge` turns any `LanguageModelV4` into an engine provider, so
providers that ship an AI SDK package but are not in the catalog still get
routing, budgets and the retry pipeline:

```ts fragment
import { createAiSdkProvider } from "@hilbras/ai-bridge";
import { openai } from "@ai-sdk/openai";

client.addProvider(createAiSdkProvider(openai("gpt-6-astra")));
```

The snippet needs `@ai-sdk/openai` installed; the bridge ships the
`LanguageModelV4` contract, not the provider packages.

The reverse direction is `createHilbrasMiddleware` from
`@hilbras/ai-middleware`, which plugs budgets, timeouts and usage reporting into
`ai`'s `wrapLanguageModel`.
