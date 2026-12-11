/**
 * Live `complete()` conformance.
 *
 * Runs the cheapest real call the catalog allows and asserts the two things the
 * hermetic suite cannot: that the provider accepts the request, and that the
 * adapter parses the answer into a non-empty string.
 *
 * Opt-in by credential only. `pnpm --filter @hilbras/sdk test:live` with keys in
 * the environment runs it; the default `test` script never collects this file,
 * so a normal CI run stays hermetic and keyless.
 */
import { expect } from "vitest";
import { HilbrasClient } from "../../src/index.js";
import { describeLive } from "./harness.js";
import type { LiveSpec } from "./specs.js";

describeLive("live: complete", "complete", async (spec: LiveSpec, credential: string) => {
  const client = new HilbrasClient({ policy: { preset: "fast" } });

  // Catalog registration, using whatever per-account options the spec carries
  // (Azure host, Bedrock region, Ollama opt-ins). The credential is passed
  // explicitly rather than read from the environment so the spec controls it.
  client.addProviderFromCatalog(spec.provider, spec.model, credential, spec.options as never);

  const text = await client.complete({
    provider: spec.provider,
    model: spec.model,
    messages: [{ role: "user", content: spec.input }],
    // The cheapest possible answer: this is a conformance check, not a quality
    // check, so the content only has to prove the round trip works.
    maxTokens: 16,
  });

  // What "verified" means: a string came back, and it is not the empty string a
  // broken parser would produce from a valid response.
  expect(typeof text).toBe("string");
  expect(text.length).toBeGreaterThan(0);

  return { text };
});
