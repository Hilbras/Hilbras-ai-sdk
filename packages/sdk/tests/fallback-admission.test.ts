/**
 * Regression tests for audit finding F-2: fallback execution must apply the
 * same model allowlist and fail-closed pricing guard as the primary request.
 */
import { describe, expect, it } from "vitest";
import { HilbrasClient } from "../src/client/client.js";
import type { Transport } from "../src/transport/transport.js";
import { DEFAULT_CAPABILITIES } from "../src/types/models.js";
import type { ProviderConfig } from "../src/types/providers.js";

function provider(name: string, models: string[]): ProviderConfig {
  return {
    name,
    baseUrl: `https://${name.toLowerCase()}.example.com/v1`,
    authentication: { type: "none" },
    adapter: "openai",
    models: models.map((model) => ({
      id: model,
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      capabilities: DEFAULT_CAPABILITIES,
    })),
  };
}

/** Record every attempted model; primary returns 400, everything else 200. */
function recordingTransport(): { transport: Transport; models: string[] } {
  const models: string[] = [];
  const transport: Transport = {
    async request(_url, init) {
      let model = "";
      try {
        model = String((JSON.parse(String(init.body)) as { model?: string }).model ?? "");
      } catch {}
      models.push(model);
      if (model === "gpt-4o") {
        return new Response(JSON.stringify({ error: { message: "bad request" } }), {
          status: 400,
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "fallback-ok" } }] }),
        { status: 200 },
      );
    },
    async stream() {
      throw new Error("unused");
    },
    abort() {},
  };
  return { transport, models };
}

function fallbackClient(transport: Transport, allowUnpricedModels = false): HilbrasClient {
  const client = new HilbrasClient({
    transport,
    budget: { sessionBudget: 1, allowUnpricedModels },
  });
  client.addProvider(provider("openai", ["gpt-4o"]));
  return client;
}

describe("fallback admission", () => {
  it("does not fall back to an undeclared catalog model", async () => {
    const { transport, models } = recordingTransport();
    const client = fallbackClient(transport);
    // Ollama declares a custom model, so the builtin qwen3 must not be used.
    client.addProvider(provider("ollama", ["llama3-custom"]));

    await expect(
      client.complete({
        provider: "openai",
        model: "gpt-4o",
        messages: [{ role: "user", content: "hi" }],
        policy: { allowFallback: true },
      }),
    ).rejects.toThrow();

    expect(models).toEqual(["gpt-4o"]);
    expect(models).not.toContain("qwen3");
  });

  it("does not fall back to an unpriced declared model under a budget", async () => {
    const { transport, models } = recordingTransport();
    const client = fallbackClient(transport);
    client.addProvider(provider("ollama", ["qwen3"]));

    await expect(
      client.complete({
        provider: "openai",
        model: "gpt-4o",
        messages: [{ role: "user", content: "hi" }],
        policy: { allowFallback: true },
      }),
    ).rejects.toThrow();

    expect(models).toEqual(["gpt-4o"]);
  });

  it("falls back to a declared unpriced model only with the explicit opt-in", async () => {
    const { transport, models } = recordingTransport();
    const client = fallbackClient(transport, true);
    client.addProvider(provider("ollama", ["qwen3"]));

    await expect(
      client.complete({
        provider: "openai",
        model: "gpt-4o",
        messages: [{ role: "user", content: "hi" }],
        policy: { allowFallback: true },
      }),
    ).resolves.toBe("fallback-ok");

    expect(models).toEqual(["gpt-4o", "qwen3"]);
  });

  it("still falls back to a declared priced model", async () => {
    const { transport, models } = recordingTransport();
    const client = new HilbrasClient({
      transport,
      budget: { sessionBudget: 1 },
    });
    client.addProvider(provider("openai", ["gpt-4o", "gpt-5.6-sol"]));

    await expect(
      client.complete({
        provider: "openai",
        model: "gpt-4o",
        messages: [{ role: "user", content: "hi" }],
        policy: { allowFallback: true },
      }),
    ).resolves.toBe("fallback-ok");

    expect(models).toEqual(["gpt-4o", "gpt-5.6-sol"]);
  });
});

describe("budget fail-closed for oversized prompts (F-1 residual)", () => {
  it("refuses before any network call when the prompt estimate alone exceeds the budget", async () => {
    const { transport, models } = recordingTransport();
    const client = new HilbrasClient({ transport, budget: { sessionBudget: 0.001 } });
    client.addProvider(provider("openai", ["gpt-4o"]));

    // A large prompt against a 0.1-cent session: the reservation must be
    // rejected from the input-token estimate, before the transport is touched.
    const messages = [
      { role: "user" as const, content: "lorem ipsum ".repeat(4_000) },
    ];

    await expect(
      client.complete({ provider: "openai", model: "gpt-4o", messages }),
    ).rejects.toThrow(/Budget reservation rejected/);

    expect(models).toEqual([]);
  });
});
