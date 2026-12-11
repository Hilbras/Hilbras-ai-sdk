/**
 * Live `stream()` conformance.
 *
 * A streaming bug is invisible to a non-streaming call: the adapter can parse a
 * complete body and still fail on SSE framing, on a chunk split across a frame
 * boundary, or on the terminal event. This asserts the three things that matter
 * from a real stream — a text chunk arrives, tokens are counted, and a finish
 * chunk closes the stream — because those are the three the adapter has to
 * produce from whatever the provider actually sends.
 */
import { expect } from "vitest";
import { HilbrasClient } from "../../src/index.js";
import { describeLive } from "./harness.js";

describeLive("live: stream", "stream", async (spec) => {
  const client = new HilbrasClient({ policy: { preset: "fast" } });
  client.addProviderFromCatalog(spec.provider, spec.model, process.env[spec.envKey]!, spec.options as never);

  let text = "";
  let sawFinish = false;
  let sawUsage = false;
  let sawError: string | undefined;

  for await (const chunk of client.stream({
    provider: spec.provider,
    model: spec.model,
    messages: [{ role: "user", content: spec.input }],
    maxTokens: 16,
  })) {
    switch (chunk.type) {
      case "text":
        text += chunk.text;
        break;
      case "usage":
        sawUsage = true;
        break;
      case "finish":
        sawFinish = true;
        break;
      case "error":
        sawError = chunk.message;
        break;
      // Reasoning, tool_call and performance are provider-dependent and are not
      // asserted here: a text-only answer is a valid stream.
      default:
        break;
    }
  }

  expect(sawError).toBeUndefined();
  expect(text.length).toBeGreaterThan(0);
  // Every adapter must close the stream; a missing finish chunk means the
  // adapter relied on the connection ending rather than on the protocol.
  expect(sawFinish).toBe(true);

  return { text, sawUsage, sawFinish };
});
