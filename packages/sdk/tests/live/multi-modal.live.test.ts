/**
 * Live `embed()` and `rerank()` conformance.
 *
 * Both are multi-modal paths with their own request shapes, and both are priced
 * from the same catalog as chat — so a broken one is a spend bug as well as a
 * correctness bug. The assertion is the shape of the result, not its content.
 */
import { expect } from "vitest";
import { HilbrasClient } from "../../src/index.js";
import { describeLive } from "./harness.js";

describeLive("live: embed", "embed", async (spec) => {
  const client = new HilbrasClient({ policy: { preset: "fast" } });
  client.addProviderFromCatalog(spec.provider, spec.model, process.env[spec.envKey]!, spec.options as never);

  const result = await client.embed({
    provider: spec.provider,
    model: spec.model,
    input: spec.input,
  });

  // One input, one vector, and the vector has to carry real dimensions —
  // a zero-length array is what a broken parse looks like.
  expect(result.embeddings).toHaveLength(1);
  expect(result.embeddings[0]!.length).toBeGreaterThan(0);

  return result;
});

describeLive("live: rerank", "rerank", async (spec) => {
  const client = new HilbrasClient({ policy: { preset: "fast" } });
  client.addProviderFromCatalog(spec.provider, spec.model, process.env[spec.envKey]!, spec.options as never);

  const documents = ["Paris is the capital of France.", "Bananas are yellow.", "The sky is blue."];

  const result = await client.rerank({
    provider: spec.provider,
    model: spec.model,
    query: spec.input,
    documents,
    topN: 2,
  });

  expect(result.results.length).toBeGreaterThan(0);
  expect(result.results.length).toBeLessThanOrEqual(2);
  // The reranker must order by relevance; the capital-of-France document has to
  // win, or the ranking is not being read.
  expect(result.results[0]!.index).toBe(0);

  return result;
});
