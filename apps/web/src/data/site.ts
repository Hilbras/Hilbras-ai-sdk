/**
 * Every claim the public page makes about the package, in one place.
 *
 * The previous project shipped a version badge and a test-count badge that had
 * already gone stale, so the numbers here are not hand-written prose: `version`,
 * `adapterCount`, `providerCount` and `frameworkCount` are read back out of the
 * repository by `scripts/check-facts.mjs`, and CI fails if this file disagrees.
 *
 * `testCount` has no cheap source to parse (it is a runtime report), so it is
 * the one value kept honest by running the suite; `pnpm --filter @hilbras/sdk
 * test` prints it, and CI runs the suite on every push anyway.
 */
export const site = {
  name: "@hilbras/sdk",
  brand: "Hilbras",
  product: "Hilbras SDK",

  title: "@hilbras/sdk — one engine for every model provider",
  description:
    "@hilbras/sdk is a zero-dependency TypeScript engine for 22 LLM providers: one call shape for streaming, tools and structured output, with budgets, retries, circuit breaking and an SSRF guard on by default. Edge-safe.",
  shortDescription:
    "22 providers behind one call shape, with budgets, retries and guardrails that ship on by default. Zero runtime dependencies.",

  /** Must match `packages/sdk/package.json`. Checked by `pnpm check:facts`. */
  version: "5.2.3",
  /** Update when the suite changes size; there is no cheap source to parse. */
  testCount: 2267,
  /** Counted from `src/adapters/*.ts` classes by `pnpm check:facts`. */
  adapterCount: 23,
  /** Counted from `src/catalog/provider-catalog.ts` by `pnpm check:facts`. */
  providerCount: 22,
  /** Counted from `src/frameworks/*` by `pnpm check:facts`. */
  frameworkCount: 10,

  /*
   * The public origin: every URL on the page and in the sitemap derives from
   * this one value. `sdk.hilbras.com` is the production host; the
   * `hilbras-sdk.vercel.app` deployment URL is an implementation detail and
   * must not appear in a canonical, because two hosts serving the same page
   * splits ranking.
   */
  url: "https://sdk.hilbras.com",
  repository: "https://github.com/Hilbras/Hilbras-ai-sdk",
  npm: "https://www.npmjs.com/package/@hilbras/sdk",
  changelog: "https://github.com/Hilbras/Hilbras-ai-sdk/blob/main/packages/sdk/CHANGELOG.md",
  organization: "https://www.hilbras.com",
  docs: "/docs/",
  license: "MIT",
  licenseUrl: "https://github.com/Hilbras/Hilbras-ai-sdk/blob/main/packages/sdk/LICENSE",
} as const;

/**
 * The provider strip. Held as data because the marquee renders the list twice
 * to make the loop seamless, and two hand-maintained copies drift apart.
 */
export const providers = [
  { initial: "O", name: "OpenAI" },
  { initial: "A", name: "Anthropic" },
  { initial: "G", name: "Google Gemini" },
  { initial: "V", name: "Vertex AI" },
  { initial: "B", name: "Bedrock" },
  { initial: "Z", name: "Azure OpenAI" },
  { initial: "M", name: "Mistral" },
  { initial: "D", name: "DeepSeek" },
  { initial: "X", name: "xAI" },
  { initial: "G", name: "Groq" },
  { initial: "O", name: "Ollama" },
  { initial: "C", name: "Cohere" },
  { initial: "T", name: "Together" },
  { initial: "F", name: "Fireworks" },
  { initial: "P", name: "Perplexity" },
  { initial: "C", name: "Cerebras" },
  { initial: "D", name: "DeepInfra" },
  { initial: "H", name: "Hugging Face" },
  { initial: "R", name: "Cohere Rerank" },
  { initial: "Y", name: "Voyage AI" },
  { initial: "S", name: "Deepgram" },
  { initial: "E", name: "ElevenLabs" },
] as const;
