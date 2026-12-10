const PRICES: Record<string, { input: number; output: number }> = {
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
};

const FALLBACK = PRICES["gpt-4.1-mini"];

/** Maximum output tokens per model, used when the caller omits max_tokens. */
const MAX_OUTPUT_TOKENS: Record<string, number> = {
  "gpt-4.1": 32_768,
  "gpt-4.1-mini": 32_768,
};

const DEFAULT_MAX_OUTPUT_TOKENS = 32_768;

/**
 * Largest prompt this proxy will accept. The value is compared against the
 * conservative token upper bound produced by estimatePromptTokens, not a
 * tokenizer count.
 */
export const MAX_PROMPT_TOKENS = 128_000;

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const price = PRICES[model] ?? FALLBACK;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export function maxOutputTokensFor(model: string): number {
  return MAX_OUTPUT_TOKENS[model] ?? DEFAULT_MAX_OUTPUT_TOKENS;
}

/** Whether the console has an explicit price for the model. Budget admission
 * fails closed for models without one instead of using the mini fallback. */
export function hasPrice(model: string): boolean {
  return Object.prototype.hasOwnProperty.call(PRICES, model);
}

/**
 * Cost to settle for a completed/terminated request.
 *
 * Provider usage is authoritative. When the usage frame never arrives but
 * content was streamed, settle at the pre-flight estimate rather than $0 so a
 * cancelled or broken stream is not free (audit lead N-1).
 */
export function settlementCostUsd(
  model: string,
  estimateUsd: number,
  usage: { inputTokens: number; outputTokens: number } | undefined,
  streamedText: boolean,
): number {
  if (usage) return estimateCostUsd(model, usage.inputTokens, usage.outputTokens);
  return streamedText ? estimateUsd : 0;
}

/**
 * Conservative upper bound on the prompt tokens a provider will bill.
 *
 * OpenAI-compatible models use byte-level BPE, where a token is never longer
 * than one UTF-8 byte, so the serialized byte length is an upper bound. A
 * fixed per-message allowance covers role/name/separator framing. Tool
 * definitions are billed as prompt content and are included.
 */
export function estimatePromptTokens(
  messages: ReadonlyArray<unknown>,
  tools?: unknown,
): number {
  const payload = JSON.stringify({ messages, tools: tools ?? null });
  const bytes = new TextEncoder().encode(payload).length;
  return bytes + 16 * messages.length;
}

/**
 * Worst-case cost reserved before dispatch: prompt cost plus the maximum
 * permitted output cost. Settlement may refund the difference but can no
 * longer exceed this reservation for the same request.
 */
export function estimateReserveUsd(
  model: string,
  promptTokens: number,
  maxOutputTokens: number,
): number {
  return estimateCostUsd(model, Math.max(0, promptTokens), Math.max(0, maxOutputTokens));
}

/**
 * Output-only estimate kept for callers that predate estimateReserveUsd.
 * Budget admission must use estimateReserveUsd instead.
 */
export function estimateMaxCostUsd(model: string, maxTokens: number): number {
  return estimateCostUsd(model, 0, maxTokens);
}
