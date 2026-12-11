/**
 * Every claim the public page makes about the package, in one place.
 *
 * The numbers are **not** written here. `scripts/gen-stats.mjs` derives them —
 * version and counts from files in the repo, the test count from a real vitest
 * run, stars from the GitHub API — and writes `stats.json`, imported below.
 * This project has shipped a stale version badge and a test count wrong by
 * hundreds; a hand-typed number is a number that goes wrong later.
 *
 * The prose that is not a count (title, description, URLs) stays here.
 */
import stats from "./stats.json";

const { version, providerCount, adapterCount, frameworkCount, testCount, stars } = stats;

export const site = {
  name: "@hilbras/sdk",
  brand: "Hilbras",
  product: "Hilbras SDK",

  title: "@hilbras/sdk — one engine for every model provider",
  description: `@hilbras/sdk is a zero-dependency TypeScript engine for ${providerCount} LLM providers: one call shape for streaming, tools and structured output, with budgets, retries, circuit breaking and an SSRF guard on by default. Edge-safe.`,
  shortDescription: `${providerCount} providers behind one call shape, with budgets, retries and guardrails that ship on by default. Zero runtime dependencies.`,

  /** All derived. Never edit `stats.json` by hand — run `pnpm gen:stats`. */
  version,
  testCount,
  providerCount,
  adapterCount,
  frameworkCount,
  stars,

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
