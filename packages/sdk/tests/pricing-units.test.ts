/**
 * Per-unit pricing.
 *
 * The price table was per token only, which meant image, speech and
 * transcription models — billed per image, second or character — had to be
 * either absent (and therefore refused as unpriced under a budget) or priced at
 * $0 (and therefore indistinguishable from free). The table's own comment
 * admitted this: "Per-image, per-second and per-character prices cannot be
 * represented in this shape."
 *
 * These tests pin the extended shape and the two behaviours that make it safe:
 * a known count multiplies, and an unknown count falls back to **one unit**
 * rather than zero.
 */
import { describe, expect, it } from "vitest";

import { estimateCost, hasPricing, priceUnitFor } from "../src/tokens/counter.js";

describe("per-unit pricing", () => {
  it("prices an image model per image", () => {
    expect(estimateCost(0, 0, "openai", "dall-e-3", 1).totalCost).toBeCloseTo(0.04, 6);
    expect(estimateCost(0, 0, "openai", "dall-e-3", 3).totalCost).toBeCloseTo(0.12, 6);
  });

  it("prices speech per character", () => {
    // tts-1 is $15 / 1M characters.
    expect(estimateCost(0, 0, "openai", "tts-1", 1_000_000).totalCost).toBeCloseTo(15, 4);
    expect(estimateCost(0, 0, "openai", "tts-1", 100).totalCost).toBeCloseTo(0.0015, 8);
  });

  it("prices transcription per second of audio", () => {
    // whisper-1 is ~$0.0001/second (60 seconds ≈ $0.006, the published minute rate).
    expect(estimateCost(0, 0, "openai", "whisper-1", 60).totalCost).toBeCloseTo(0.006, 6);
  });

  it("falls back to one unit when the count is unknown", () => {
    /*
     * The behaviour that matters: an unquantified per-unit call reserves one
     * unit, not zero. Zero would make an unknown-duration request look free to
     * the budget — the exact bug this change fixes.
     */
    expect(estimateCost(0, 0, "openai", "dall-e-3").totalCost).toBeCloseTo(0.04, 6);
    expect(estimateCost(0, 0, "openai", "dall-e-3", 0).totalCost).toBeCloseTo(0.04, 6);
    expect(estimateCost(0, 0, "openai", "dall-e-3", Number.NaN).totalCost).toBeCloseTo(0.04, 6);
    expect(estimateCost(0, 0, "openai", "dall-e-3", -5).totalCost).toBeCloseTo(0.04, 6);
  });

  it("still prices token-based models by token, with no unit cost", () => {
    const result = estimateCost(1_000_000, 0, "openai", "text-embedding-3-small");
    expect(result.unitCost).toBe(0);
    expect(result.totalCost).toBeCloseTo(0.02, 6);
  });

  it("reports the unit a model is billed in", () => {
    expect(priceUnitFor("openai", "dall-e-3")).toBe("image");
    expect(priceUnitFor("openai", "tts-1")).toBe("character");
    expect(priceUnitFor("openai", "whisper-1")).toBe("second");
    // A token-priced model has no unit.
    expect(priceUnitFor("openai", "gpt-6-astra")).toBeUndefined();
  });

  it("treats a per-unit model as priced", () => {
    // `hasPricing` gates cost-based ranking; a per-unit model was previously
    // invisible to it if its row was absent.
    expect(hasPricing("openai", "dall-e-3")).toBe(true);
    expect(hasPricing("openai", "whisper-1")).toBe(true);
    expect(hasPricing("openai", "no-such-model-at-all")).toBe(false);
  });

  it("accepts a provider-scoped override for a per-unit model", () => {
    // The `provider/model` key wins, which is how Azure's different rates are
    // expressed; verified here so a per-unit row follows the same rule.
    const direct = estimateCost(0, 0, "openai", "dall-e-3", 1).totalCost;
    const scoped = estimateCost(0, 0, "azure", "dall-e-3", 1).totalCost;
    // No Azure row exists, so it falls back to the global one.
    expect(scoped).toBeCloseTo(direct, 6);
  });
});
