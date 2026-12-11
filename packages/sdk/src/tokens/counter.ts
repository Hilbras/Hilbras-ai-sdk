/**
 * @hilbras/sdk — Token Counter
 *
 * Estimates token counts for messages and text. Uses a multi-heuristic
 * approach by default with optional pluggable tokenizer for accurate BPE counting.
 * No external dependencies by default.
 */

export interface TokenEstimate {
  text: string;
  tokens: number;
  chars: number;
}

/**
 * Pluggable tokenizer interface. Implement this to provide accurate
 * BPE tokenization (e.g., via tiktoken WASM or a custom tokenizer).
 */
export interface Tokenizer {
  /** Count tokens in a string */
  count(text: string): number;
}

let _customTokenizer: Tokenizer | null = null;

/**
 * Set a custom tokenizer for accurate token counting.
 * Pass null to reset to the default heuristic.
 *
 * **DEPRECATED**: Use the `tokenizer` option on `HilbrasClientConfig` instead.
 * The global singleton approach causes conflicts when multiple clients are used
 * in the same process. Per-client tokenizers are scoped and safe.
 *
 * @deprecated Use `new HilbrasClient({ tokenizer: ... })` instead.
 *
 * @example
 * ```ts
 * // Instead of:
 * setTokenizer({ count: (text) => tiktoken.encode(text).length });
 *
 * // Use:
 * const client = new HilbrasClient({
 *   tokenizer: { count: (text) => tiktoken.encode(text).length },
 * });
 * ```
 */
export function setTokenizer(tokenizer: Tokenizer | null): void {
  _customTokenizer = tokenizer;
}

/**
 * Get the currently active tokenizer (custom or null for default heuristic).
 */
export function getTokenizer(): Tokenizer | null {
  return _customTokenizer;
}

/**
 * Improved multi-heuristic token estimator.
 *
 * Rules of thumb (empirical, based on GPT-4/Claude tokenization):
 * - English text: ~4 chars/token for plain text, ~3.5 for mixed content
 * - Code: ~3 chars/token (shorter tokens due to syntax)
 * - CJK characters: ~1-2 tokens per character
 * - Whitespace-heavy text: closer to 4 chars/token
 * - JSON/structured: ~3 chars/token
 */
function improvedEstimate(text: string): number {
  if (!text) return 0;

  // Count character categories
  let cjkCount = 0;
  let alphaCount = 0;
  let digitCount = 0;
  let spaceCount = 0;
  let punctuationCount = 0;
  let otherCount = 0;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjkCount++; // CJK Unified
    else if (code >= 0x3040 && code <= 0x309f) cjkCount++; // Hiragana
    else if (code >= 0x30a0 && code <= 0x30ff) cjkCount++; // Katakana
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) alphaCount++;
    else if (code >= 0x30 && code <= 0x39) digitCount++;
    else if (code === 0x20 || code === 0x0a || code === 0x0d) spaceCount++;
    else if (code >= 0x21 && code <= 0x2f || code >= 0x3a && code <= 0x40 || code >= 0x5b && code <= 0x60 || code >= 0x7b && code <= 0x7e) punctuationCount++;
    else otherCount++;
  }

  const total = text.length;

  // Pure CJK: ~1.5 tokens per character
  if (cjkCount === total) {
    return Math.ceil(cjkCount * 1.5);
  }

  // Mixed content: weighted estimate
  // CJK chars count as ~1.5 tokens each
  // Alpha/digit count as ~1 token per 3.5 chars
  // Spaces/punctuation count as ~1 token per 5 chars (they're often merged)
  const cjkTokens = cjkCount * 1.5;
  const alphaTokens = alphaCount / 3.5;
  const digitTokens = digitCount / 3;
  const spaceTokens = spaceCount / 6;
  const punctTokens = punctuationCount / 4;
  const otherTokens = otherCount / 4;

  const estimated = cjkTokens + alphaTokens + digitTokens + spaceTokens + punctTokens + otherTokens;

  // Add 10% buffer for subword splits and special tokens
  return Math.max(1, Math.ceil(estimated * 1.1));
}

/** Estimate tokens from text using the active tokenizer or improved heuristic */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  if (_customTokenizer) return _customTokenizer.count(text);
  return improvedEstimate(text);
}

/** Estimate tokens for a message array */
export function estimateMessageTokens(
  messages: Array<{ role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string; name?: string }>
): TokenEstimate {
  let total = 0;
  let chars = 0;

  for (const msg of messages) {
    // Role overhead (~4 tokens per message for role + separator)
    total += 4;
    chars += (msg.role?.length ?? 0) + 2;

    // Content
    const content = msg.content ?? "";
    total += estimateTokens(content);
    chars += content.length;

    // Tool calls (if any)
    if (msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        total += estimateTokens(JSON.stringify(tc));
        chars += JSON.stringify(tc).length;
      }
    }
  }

  return { text: messages.map((m) => m.content ?? "").join(""), tokens: total, chars };
}

/** Estimate tokens for tool definitions */
export function estimateToolTokens(
  tools: Array<{ function: { name: string; description: string; parameters: Record<string, unknown> } }>
): TokenEstimate {
  let total = 0;
  let chars = 0;

  for (const tool of tools) {
    total += estimateTokens(tool.function.name);
    total += estimateTokens(tool.function.description);
    total += estimateTokens(JSON.stringify(tool.function.parameters));
    chars += tool.function.name.length + tool.function.description.length + JSON.stringify(tool.function.parameters).length;
  }

  return { text: "", tokens: total, chars };
}

/**
 * Approximate pricing per 1M tokens (USD), keyed by model id or `provider/model`.
 *
 * Verified 2026-12-03 against each provider's official pricing page; see
 * PRICING-RESEARCH-2026-12-03.md for one source URL per provider block.
 * Embedding rows are input-only (`output: 0`).
 *
 * Legacy rows are retained so models already in use stay priced; update them
 * when the provider publishes a change rather than deleting them (deleting a
 * row makes the model unpriced, which a configured budget now rejects).
 *
 * **Per-unit prices.** Image, speech and transcription are billed per image,
 * per second of audio, or per character — none of which is a token count. A row
 * for one of those carries a `unit` alongside (or instead of) the token prices:
 *
 *   { unit: { kind: "image" } }                 $0.04 per image
 *   { unit: { kind: "second" } }                $0.0001 per second
 *   { unit: { kind: "character" } }             $0.00003 per character
 *
 * `estimateCost` multiplies `unitAmount` by that price, and a caller that
 * cannot know the unit count (an unknown duration) gets the per-unit price back
 * as a conservative floor rather than zero. This replaces the previous
 * limitation where a per-image model had to be priced at $0 and therefore
 * looked free to the budget.
 */
export type PriceUnit = "image" | "second" | "character" | "clip";

export interface ModelPrice {
  /** USD per 1M input tokens. */
  input?: number;
  /** USD per 1M output tokens. */
  output?: number;
  /** Per-unit pricing for non-token modalities. */
  unit?: { kind: PriceUnit; price: number };
}

const PRICING: Record<string, ModelPrice> = {
  // OpenAI — https://developers.openai.com/api/docs/pricing
  "gpt-6.2-astra": { input: 8.00, output: 40.00 },
  "gpt-6-astra": { input: 10.00, output: 50.00 },
  "gpt-6.2-sol": { input: 2.00, output: 10.00 },
  "gpt-6.1-sol": { input: 2.00, output: 10.00 },
  "gpt-6.1-terra": { input: 1.00, output: 5.00 },
  "gpt-6-sol": { input: 2.00, output: 10.00 },
  "gpt-6-luna": { input: 0.10, output: 0.50 },
  "gpt-5.6-sol": { input: 5.00, output: 30.00 },
  "gpt-5.6-terra": { input: 2.00, output: 12.00 },
  "gpt-5.6-luna": { input: 0.20, output: 1.20 },
  "gpt-5.5": { input: 5.00, output: 30.00 },
  "gpt-5.5-pro": { input: 30.00, output: 180.00 },
  "gpt-5.4": { input: 2.50, output: 15.00 },
  "gpt-5.4-pro": { input: 30.00, output: 180.00 },
  "gpt-5.4-mini": { input: 0.75, output: 4.50 },
  "gpt-5.4-nano": { input: 0.20, output: 1.25 },
  "gpt-5.2": { input: 1.75, output: 14.00 },
  "gpt-5.2-pro": { input: 21.00, output: 168.00 },
  "gpt-5.1": { input: 1.25, output: 10.00 },
  "gpt-5": { input: 1.25, output: 10.00 },
  "gpt-5-mini": { input: 0.25, output: 2.00 },
  "gpt-5-nano": { input: 0.05, output: 0.40 },
  "gpt-5-pro": { input: 15.00, output: 120.00 },
  "gpt-4.1": { input: 2.00, output: 8.00 },
  "gpt-4.1-mini": { input: 0.40, output: 1.60 },
  "gpt-4o": { input: 2.50, output: 10.00 },
  "gpt-4o-mini": { input: 0.15, output: 0.60 },
  "text-embedding-3-small": { input: 0.02, output: 0 },
  "text-embedding-3-large": { input: 0.13, output: 0 },
  // Legacy OpenAI reasoning rows (retained so they stay priced; retired soon)
  "o3": { input: 2.00, output: 8.00 },
  "o3-mini": { input: 1.10, output: 4.40 },
  "o4-mini": { input: 1.10, output: 4.40 },

  // Anthropic — https://platform.claude.com/docs/en/about-claude/pricing
  "claude-fable-5-2": { input: 8.00, output: 40.00 },
  "claude-fable-5-1": { input: 10.00, output: 50.00 },
  "claude-fable-5": { input: 10.00, output: 50.00 },
  "claude-opus-5-5": { input: 4.00, output: 20.00 },
  "claude-opus-5": { input: 5.00, output: 25.00 },
  "claude-sonnet-5-5": { input: 2.00, output: 10.00 },
  "claude-sonnet-5": { input: 2.00, output: 10.00 },
  "claude-sonnet-4-6": { input: 3.00, output: 15.00 },
  "claude-haiku-5-5": { input: 0.10, output: 0.50 },
  "claude-haiku-4-5": { input: 1.00, output: 5.00 },

  // Google Gemini API — https://ai.google.dev/gemini-api/docs/pricing
  "gemini-4-carbon": { input: 4.00, output: 20.00 },
  "gemini-4-neon": { input: 3.00, output: 15.00 },
  "gemini-4-hydrogen": { input: 1.50, output: 7.50 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash-lite": { input: 0.30, output: 2.50 },
  "gemini-3.1-pro-preview": { input: 2.00, output: 12.00 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.50 },
  "gemini-3-flash-preview": { input: 0.50, output: 3.00 },
  "gemini-2.5-flash-lite": { input: 0.10, output: 0.40 },
  "gemini-2.5-pro": { input: 1.25, output: 10.00 },
  "gemini-2.5-flash": { input: 0.30, output: 2.50 },
  "gemini-embedding-2": { input: 0.20, output: 0 },
  "gemini-embedding-001": { input: 0.15, output: 0 },

  // Google Vertex AI — https://cloud.google.com/vertex-ai/generative-ai/pricing
  "google/gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "google/gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "google/gemini-3.5-flash-lite": { input: 0.15, output: 1.25 },
  "google/gemini-2.5-pro": { input: 1.25, output: 10.00 },
  "google/gemini-2.5-flash": { input: 0.30, output: 2.50 },

  // Azure OpenAI — https://azure.microsoft.com/en-us/pricing/details/azure-openai/
  "azure/gpt-6-astra": { input: 10.00, output: 50.00 },
  "azure/gpt-5.6-sol": { input: 4.00, output: 20.00 },
  "azure/gpt-4o": { input: 2.50, output: 10.00 },

  // Bedrock (us-east-1) — https://aws.amazon.com/bedrock/pricing/
  "anthropic.claude-fable-5-2": { input: 8.80, output: 44.00 },
  "anthropic.claude-fable-5-1": { input: 11.00, output: 55.00 },
  "anthropic.claude-opus-5-5": { input: 4.40, output: 22.00 },
  "anthropic.claude-opus-5": { input: 5.50, output: 27.50 },
  "anthropic.claude-sonnet-5-5": { input: 2.20, output: 11.00 },
  "anthropic.claude-sonnet-5": { input: 2.20, output: 11.00 },
  "anthropic.claude-haiku-5-5": { input: 0.11, output: 0.55 },
  "deepseek.v3.2": { input: 0.62, output: 1.85 },
  "mistral.mistral-large-3-25-12": { input: 0.50, output: 1.50 },

  // DeepSeek — https://api-docs.deepseek.com/quick_start/pricing (peak rates)
  "deepseek-v4-pro": { input: 1.32, output: 3.96 },
  "deepseek-flash": { input: 0.30, output: 1.20 },
  // Legacy DeepSeek rows (aliases now route to the successors above)
  "deepseek-chat": { input: 0.30, output: 1.20 },
  "deepseek-reasoner": { input: 1.32, output: 3.96 },

  // xAI — https://docs.x.ai/docs/pricing
  "grok-4.7": { input: 2.00, output: 6.00 },
  "grok-4.6": { input: 2.00, output: 6.00 },
  "grok-4.5": { input: 2.00, output: 6.00 },
  "grok-4.3": { input: 1.25, output: 2.50 },
  "grok-4.20-0309-reasoning": { input: 1.25, output: 2.50 },
  // Legacy xAI rows
  "grok-3": { input: 3.00, output: 15.00 },
  "grok-3-mini": { input: 0.30, output: 0.50 },

  // Mistral — https://mistral.ai/pricing
  "mistral-large-latest": { input: 0.50, output: 1.50 },
  "mistral-small-latest": { input: 0.10, output: 0.30 },
  "codestral-latest": { input: 0.30, output: 0.90 },

  // Together AI — https://docs.together.ai/docs/serverless/models
  "deepseek-ai/DeepSeek-V4.1-Flash": { input: 0.30, output: 1.20 },
  "deepseek-ai/DeepSeek-V4.1-Flash-1017": { input: 0.30, output: 1.20 },
  "moonshotai/Kimi-K3.1-Pro": { input: 2.00, output: 10.00 },
  "moonshotai/Kimi-K3": { input: 3.00, output: 15.00 },
  "Qwen/Qwen3.8-Flash": { input: 0.15, output: 0.47 },

  // Fireworks AI — https://docs.fireworks.ai/serverless/pricing
  "accounts/fireworks/models/deepseek-v4p1-flash-1017": { input: 0.30, output: 1.20 },
  "accounts/fireworks/models/kimi-k3p1-pro": { input: 2.00, output: 10.00 },
  "accounts/fireworks/models/glm-5p3": { input: 1.40, output: 4.40 },
  "accounts/fireworks/models/qwen3p8-max": { input: 2.00, output: 6.00 },
  "accounts/fireworks/models/minimax-m3": { input: 0.30, output: 1.20 },

  // Voyage AI embeddings — https://docs.voyageai.com/docs/pricing
  "voyage-4-large": { input: 0.12, output: 0 },
  "voyage-4": { input: 0.06, output: 0 },
  "voyage-4-lite": { input: 0.02, output: 0 },
  "voyage-3-large": { input: 0.18, output: 0 },
  "voyage-code-3": { input: 0.18, output: 0 },
  "voyage-3": { input: 0.06, output: 0 },
  "voyage-3-lite": { input: 0.02, output: 0 },

  // Cohere (legacy rows from the pricing-page FAQ)
  "command-r-plus-08-2024": { input: 2.50, output: 10.00 },
  "command-r-plus-04-2024": { input: 3.00, output: 15.00 },
  "command-r-03-2024": { input: 0.50, output: 1.50 },
  "command-r-08-2024": { input: 0.15, output: 0.60 },
  "command": { input: 1.00, output: 2.00 },
  "command-light": { input: 0.30, output: 0.60 },

  /*
   * Per-unit rows. These were previously absent, which meant an image, speech
   * or transcription call priced at $0 and looked free to the budget. Prices are
   * the published list rates; each needs re-verification like any other row.
   */

  // OpenAI images — https://platform.openai.com/docs/pricing
  "dall-e-3": { unit: { kind: "image", price: 0.04 } },
  "gpt-image-1": { unit: { kind: "image", price: 0.04 } },

  // OpenAI speech — $15 / 1M characters for tts-1
  "tts-1": { unit: { kind: "character", price: 0.000015 } },
  "tts-1-hd": { unit: { kind: "character", price: 0.00003 } },

  // OpenAI transcription — $0.006 per audio minute ~= $0.0001 per second
  "whisper-1": { unit: { kind: "second", price: 0.0001 } },

  // Deepgram — per audio minute, same order of magnitude
  "nova-2": { unit: { kind: "second", price: 0.0000717 } },
  "nova-2-medical": { unit: { kind: "second", price: 0.000117 } },

  // Video — billed per clip by duration tier; the row is the common 5-second
  // length. A longer clip costs more, so this is a floor rather than exact.
  "fal-ai/luma-dream-machine": { unit: { kind: "clip", price: 0.24 } },
  "ray-2": { unit: { kind: "clip", price: 0.30 } },

  // ElevenLabs — credit-based; this is the Flash tier list rate per character
  "eleven_flash_v2_5": { unit: { kind: "character", price: 0.000015 } },
  "eleven_multilingual_v2": { unit: { kind: "character", price: 0.00003 } },
};

/**
 * Whether a model has a known price. `estimateCost` reports 0 for an unknown
 * model, which is indistinguishable from a genuinely free one — so callers
 * that rank or filter by cost must check this first.
 */
export function hasPricing(provider: string, model: string): boolean {
  // Provider-scoped rows win: the same model id can have a different price on
  // Azure/Bedrock (for example gpt-5.6-sol is $4/$20 on Azure, $5/$30 direct).
  return PRICING[`${provider}/${model}`] !== undefined || PRICING[model] !== undefined;
}

/**
 * Calculate cost estimate from provider and token counts, plus an optional
 * count of billable units for a per-image / per-second / per-character model.
 *
 * `unitAmount` is what the caller can know before the call: `n` images for a
 * generation, a requested duration for speech, a character count for text. When
 * it is omitted and the row prices a unit, the estimate is **one unit** — a
 * floor, not zero, so a budget sees something rather than treating the call as
 * free.
 */
export function estimateCost(
  inputTokens: number,
  outputTokens: number,
  provider: string,
  model: string,
  unitAmount?: number,
): { inputCost: number; outputCost: number; unitCost: number; totalCost: number; currency: string } {
  const pricing = PRICING[`${provider}/${model}`] ?? PRICING[model] ?? {};

  const inputCost = Math.max(0, (inputTokens / 1_000_000) * (pricing.input ?? 0));
  const outputCost = Math.max(0, (outputTokens / 1_000_000) * (pricing.output ?? 0));

  let unitCost = 0;
  if (pricing.unit) {
    // A caller that does not know the count still reserves one unit, so an
    // unquantified per-unit call is never mistaken for a free one.
    const amount = Number.isFinite(unitAmount) && (unitAmount as number) > 0 ? (unitAmount as number) : 1;
    unitCost = Math.max(0, amount * pricing.unit.price);
  }

  return {
    inputCost,
    outputCost,
    unitCost,
    totalCost: inputCost + outputCost + unitCost,
    currency: "USD",
  };
}

/** The unit a model's price is expressed in, if it is not (only) per token. */
export function priceUnitFor(provider: string, model: string): PriceUnit | undefined {
  return (PRICING[`${provider}/${model}`] ?? PRICING[model])?.unit?.kind;
}
