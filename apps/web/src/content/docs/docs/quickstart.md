---
title: Quickstart
description: Install the SDK and make your first completion.
---

## Install

```bash
pnpm add @hilbras/sdk
```

## First call

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();
client.addProviderFromCatalog("openai", "gpt-4.1-mini", process.env.OPENAI_API_KEY!);

for await (const chunk of client.stream({
  provider: "openai",
  model: "gpt-4.1-mini",
  messages: [{ role: "user", content: "Hello" }],
})) {
  if (chunk.type === "text") process.stdout.write(chunk.text);
}
```

Server-only helpers such as `loadConfig` and the synchronous request signer live
in `@hilbras/sdk/node`. The root entry is edge-safe.
