/**
 * @hilbras/sdk — tests/client/provider-case.test.ts
 *
 * Regression tests for issue #121: provider IDs registered through the
 * catalog are canonicalized to PascalCase ("openai" -> "OpenAI"), but callers
 * naturally use the lowercase catalog id in `provider:` fields. Both
 * spellings must resolve to the same provider and adapter.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { HilbrasClient } from "../../src/client/client.js";
import { ProviderRegistry } from "../../src/providers/registry.js";
import type { ProviderConfig } from "../../src/types/providers.js";
import { DEFAULT_CAPABILITIES } from "../../src/types/models.js";

const MODEL_ID = "gpt-4o";

function response(payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const completion = {
  id: "chatcmpl-case",
  object: "chat.completion",
  created: 0,
  model: MODEL_ID,
  choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
};

describe("ProviderRegistry case-insensitive lookup (issue #121)", () => {
  const config: ProviderConfig = {
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    authentication: { type: "none" },
    adapter: "openai",
    models: [{ id: MODEL_ID, contextWindow: 128_000, capabilities: DEFAULT_CAPABILITIES }],
  };

  it("resolves exact, lowercase and uppercase spellings to the same entry", () => {
    const registry = new ProviderRegistry();
    registry.add(config);

    expect(registry.canonicalName("OpenAI")).toBe("OpenAI");
    expect(registry.canonicalName("openai")).toBe("OpenAI");
    expect(registry.canonicalName("OPENAI")).toBe("OpenAI");
    expect(registry.get("openai")?.name).toBe("OpenAI");
    expect(registry.getOrThrow("OPENAI").name).toBe("OpenAI");
  });

  it("remove() is case-insensitive and exact matches win", () => {
    const registry = new ProviderRegistry();
    registry.add(config);
    expect(registry.remove("OPENAI")).toBe(true);
    expect(registry.get("OpenAI")).toBeUndefined();
  });
});

describe("HilbrasClient provider name normalization (issue #121)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts lowercase, PascalCase and uppercase provider names for complete()", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(completion)));

    const client = new HilbrasClient();
    // The helper registers under the catalog id and keeps the display name as
    // a label; issue #121 is that requests may use any casing of either.
    expect(client.addProviderFromCatalog("openai", MODEL_ID, "sk-test-key")).toBe("openai");

    for (const provider of ["openai", "OpenAI", "OPENAI"]) {
      const result = await client.complete({
        provider,
        model: MODEL_ID,
        messages: [{ role: "user", content: "hello" }],
      });
      expect(result).toBe("ok");
    }
  });

  it("still rejects genuinely unknown providers", async () => {
    const client = new HilbrasClient();
    await expect(
      client.complete({
        provider: "no-such-provider",
        model: MODEL_ID,
        messages: [{ role: "user", content: "hello" }],
      }),
    ).rejects.toThrow(/no-such-provider/);
  });
});
