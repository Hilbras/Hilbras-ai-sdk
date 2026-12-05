const PRICES: Record<string, { input: number; output: number }> = {
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
};

const FALLBACK = PRICES["gpt-4.1-mini"];

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const price = PRICES[model] ?? FALLBACK;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

export function estimateMaxCostUsd(model: string, maxTokens: number): number {
  return estimateCostUsd(model, 0, maxTokens);
}
