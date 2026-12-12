---
title: Examples
description: Four complete recipes — streaming, budget with fallback, structured output, and a multi-modal call — each typechecked against the built package.
---

Each block below is a whole program, and the documentation guard compiles every
one against the published `dist/`. They make real calls, so they need a key.

## 1. Stream a completion

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient();
client.addProviderFromCatalog("openai", "gpt-6-astra", process.env.OPENAI_API_KEY!);

let text = "";
for await (const chunk of client.stream({
  provider: "openai",
  model: "gpt-6-astra",
  messages: [{ role: "user", content: "Explain vector search in one paragraph." }],
})) {
  if (chunk.type === "text") {
    text += chunk.text;
    process.stdout.write(chunk.text);
  }
}

console.log(`\n\n${text.length} characters received`);
```

`chunk.type` is exhaustive — `text`, `reasoning`, `tool_call`, `usage`, `finish`,
`performance`, `error` — so narrowing is a type check, not a guess.

## 2. Budget with a fallback

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient({
  budget: { sessionBudget: 2, perRequestBudget: 0.25 },
  policy: { preset: "production", allowFallback: true },
});

client.addProviderFromCatalog("openai", "gpt-6-astra", process.env.OPENAI_API_KEY!);
client.addProviderFromCatalog("anthropic", "claude-sonnet-5", process.env.ANTHROPIC_API_KEY!);

const answer = await client.complete({
  provider: "openai",
  model: "gpt-6-astra",
  messages: [{ role: "user", content: "Summarise this ticket: my card was declined twice." }],
  maxTokens: 256,
});

const spent = client.costReport();
console.log(answer);
console.log(`spent $${spent.totalActual.toFixed(6)} of $2, ${spent.remainingBudget}`);
```

The reservation happens before the provider is called, so a request that would
exceed `perRequestBudget` never reaches the network.

## 3. Structured output with a schema library

```ts
import * as v from "valibot";
import { HilbrasClient, standardSchema } from "@hilbras/sdk";

const client = new HilbrasClient();
client.addProviderFromCatalog("openai", "gpt-6-astra", process.env.OPENAI_API_KEY!);

const ticket = await client.complete({
  provider: "openai",
  model: "gpt-6-astra",
  messages: [{ role: "user", content: "Classify: 'the app crashes when I upload a PDF'" }],
  output: standardSchema(
    v.object({
      category: v.picklist(["billing", "technical", "account"]),
      urgency: v.picklist(["low", "normal", "high"]),
    }),
  ),
});

console.log(ticket.category, ticket.urgency);
```

`standardSchema` accepts Zod, Valibot and ArkType alike. Validation runs against
the schema, and a malformed answer is repaired before it is returned rather than
thrown on the first bad parse.

## 4. A multi-modal call

```ts
import { HilbrasClient } from "@hilbras/sdk";

const client = new HilbrasClient({ budget: { sessionBudget: 0.5 } });
client.addProviderFromCatalog("voyageai", "voyage-3-lite", process.env.VOYAGE_API_KEY!);

const embedded = await client.embed({
  provider: "voyageai",
  model: "voyage-3-lite",
  input: ["first document", "second document"],
});

console.log(`${embedded.embeddings.length} vectors, ${embedded.embeddings[0].length} dimensions`);
console.log(`usage: ${embedded.usage.totalTokens} tokens`);
```

Embeddings report usage, so the reservation settles at the measured count rather
than the estimate.

## Running these

```bash
npm install @hilbras/sdk
export OPENAI_API_KEY=sk-...
node --experimental-strip-types example.ts
```

Node 22.13+ runs the TypeScript directly. On an edge runtime, the same code works
except anything importing from `@hilbras/sdk/node`.

## Related

- [Quickstart](/docs/quickstart/) — the smallest version of each of these.
- [Core concepts](/docs/guides/concepts/) — why the budget behaves this way.
- [Multi-modal](/docs/guides/multi-modal/) — the other five call types.
