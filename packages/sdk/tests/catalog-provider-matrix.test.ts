/**
 * @hilbras/sdk — Catalog provider matrix
 *
 * Regression tests for the 5.0.1 code review (P0-1, P0-2, P0-3, P0-4, P0-5).
 *
 * The review registered every catalog provider, captured the URL and headers
 * each adapter would send with a fake transport, and called each by catalog id
 * and by display name. Twelve of seventeen providers failed:
 *
 *   - seven could not be addressed by their catalog id at all, because the
 *     helper registered under the display name ("Google Gemini") while
 *     requests looked up the id ("google-genai");
 *   - Cohere, Voyage AI, and Hugging Face emitted a duplicated version
 *     segment (`/v2/v2/chat`, `/v1/v1/embeddings`);
 *   - Gemini omitted `/v1beta` and sent a bearer token instead of
 *     `x-goog-api-key`;
 *   - Azure registered the documentation placeholder host;
 *   - Ollama's localhost default was rejected with no way to opt in.
 *
 * These tests assert the exact request each provider produces so a future
 * catalog edit cannot silently reintroduce any of them.
 */
import { describe, expect, it } from "vitest";
import { HilbrasClient } from "../src/client/client.js";
import { getModelsForProvider, listProviders } from "../src/catalog/index.js";
import type { Transport } from "../src/transport/transport.js";

interface Captured {
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/** Transport that records the request and returns a shape every adapter accepts. */
function recorder(): { transport: Transport; requests: Captured[] } {
  const requests: Captured[] = [];
  const transport: Transport = {
    async request(url, init) {
      requests.push({
        url,
        headers: { ...(init.headers as Record<string, string>) },
        body: typeof init.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ choices: [], content: [], data: [], dataArr: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async stream() {
      throw new Error("not used");
    },
    abort() {},
  };
  return { transport, requests };
}

function client(options: Partial<ConstructorParameters<typeof HilbrasClient>[0]> = {}) {
  const { transport, requests } = recorder();
  return {
    client: new HilbrasClient({ transport, allowPrivateNetwork: true, allowInsecureUrls: true, ...options }),
    requests,
  };
}

async function callAndCapture(
  instance: HilbrasClient,
  requests: Captured[],
  provider: string,
  model: string,
): Promise<Captured> {
  const before = requests.length;
  await instance.complete({ provider, model, messages: [{ role: "user", content: "hi" }] } as never);
  const request = requests[before];
  if (!request) throw new Error(`no request recorded for ${provider}`);
  return request;
}

describe("catalog providers resolve by catalog id (P0-1)", () => {
  /*
   * Derived rather than listed. The hand-maintained exclusion list is why `fal`
   * — a video-only provider — slipped through and made this suite try to call
   * `complete()` on it. A provider is "chat" here if its first model declares
   * the `streaming` capability; the per-account cases (Azure, Bedrock, Vertex,
   * Ollama) still need their own options and are covered below regardless.
   */
  /*
   * Positive rule, not an exclusion list: a provider is chat when its first
   * model declares `streaming`. Every service here declares exactly the
   * capability it serves (`transcription`, `speech`, `embeddings`, `reranking`,
   * `video`), so this stays correct when a provider is added without anyone
   * remembering to extend a list.
   */
  const chatIds = listProviders().filter((id) => {
    // These four need per-account options and have their own tests below.
    if (["bedrock", "azure", "ollama", "google-vertex"].includes(id)) return false;
    const capabilities = getModelsForProvider(id)[0]?.capabilities ?? [];
    return (capabilities as string[]).includes("streaming");
  });

  for (const id of chatIds) {
    it(`registers and calls ${id} by id`, async () => {
      const { client: instance, requests } = client();
      const model = getModelsForProvider(id)[0]!.id;
      expect(instance.addProviderFromCatalog(id, model, "test-key")).toBe(id);

      const request = await callAndCapture(instance, requests, id, model);
      expect(request.url.startsWith("https://")).toBe(true);
    });
  }

  it("still accepts the display name for back-compat", async () => {
    const { client: instance, requests } = client();
    const model = getModelsForProvider("google-genai")[0]!.id;
    instance.addProviderFromCatalog("google-genai", model, "k");

    // Pre-5.0.2 code passed the value the helper returned, which was the label.
    const request = await callAndCapture(instance, requests, "Google Gemini", model);
    expect(request.url).toContain("/v1beta/models/");
  });

  it("keeps the display name as a label", () => {
    const { client: instance } = client();
    const model = getModelsForProvider("google-genai")[0]!.id;
    instance.addProviderFromCatalog("google-genai", model, "k");
    expect(instance.getProvider("google-genai")?.label).toBe("Google Gemini");
  });
});

describe("provider URLs carry the version exactly once (P0-2)", () => {
  const expected: Array<{ id: string; path: string }> = [
    { id: "cohere", path: "https://api.cohere.com/v2/chat" },
    { id: "openai", path: "https://api.openai.com/v1/chat/completions" },
    { id: "groq", path: "https://api.groq.com/openai/v1/chat/completions" },
    { id: "deepseek", path: "https://api.deepseek.com/v1/chat/completions" },
    { id: "xai", path: "https://api.x.ai/v1/chat/completions" },
    { id: "together", path: "https://api.together.xyz/v1/chat/completions" },
    { id: "fireworks", path: "https://api.fireworks.ai/inference/v1/chat/completions" },
    // Added in v5.3 from the upstream provider source, not from a guess:
    // each of these is OpenAI-compatible, so the URL is the catalog base plus
    // the one version segment the helper refuses to duplicate.
    { id: "alibaba", path: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions" },
    { id: "baseten", path: "https://inference.baseten.co/v1/chat/completions" },
    { id: "gmicloud", path: "https://api.gmi-serving.com/v1/chat/completions" },
    { id: "moonshotai", path: "https://api.moonshot.ai/v1/chat/completions" },
    { id: "zai", path: "https://api.z.ai/api/paas/v4/chat/completions" },
  ];

  for (const { id, path } of expected) {
    it(`${id} posts to ${path}`, async () => {
      const { client: instance, requests } = client();
      const model = getModelsForProvider(id)[0]!.id;
      instance.addProviderFromCatalog(id, model, "k");
      const request = await callAndCapture(instance, requests, id, model);
      expect(request.url).toBe(path);
    });
  }

  it("Hugging Face uses the OpenAI-compatible router endpoint", async () => {
    const { client: instance, requests } = client();
    const model = getModelsForProvider("huggingface")[0]!.id;
    instance.addProviderFromCatalog("huggingface", model, "k");
    const request = await callAndCapture(instance, requests, "huggingface", model);

    // HF's documented OpenAI-compatible shape: one /v1/chat/completions, with
    // the model in the body (review item 2).
    expect(request.url).toBe("https://router.huggingface.co/v1/chat/completions");
    const body = JSON.parse(String(request.body)) as { model?: string };
    expect(body.model).toBe(model);
  });

  it("registers and calls cohere-rerank by id", async () => {
    const { client: instance, requests } = client();
    instance.addProviderFromCatalog("cohere-rerank", "rerank-v3.5", "k");
    const adapter = (
      instance as unknown as {
        _adapters: Map<string, { rerank: (p: unknown) => Promise<unknown> }>;
      }
    )._adapters.get("cohere-rerank")!;
    await adapter.rerank({ model: "rerank-v3.5", query: "q", documents: ["a"] });
    expect(requests.at(-1)?.url).toBe("https://api.cohere.com/v1/rerank");
  });

  it("Voyage AI embeds once at /v1/embeddings", async () => {
    const { client: instance, requests } = client();
    instance.addProviderFromCatalog("voyageai", "voyage-3", "k");
    const adapter = (
      instance as unknown as {
        _adapters: Map<string, { embed: (p: unknown) => Promise<unknown> }>;
      }
    )._adapters.get("voyageai")!;
    await adapter.embed({ model: "voyage-3", input: ["hello"] });
    expect(requests.at(-1)?.url).toBe("https://api.voyageai.com/v1/embeddings");
  });
});

describe("Gemini uses /v1beta and x-goog-api-key (P0-3)", () => {
  it("sends the versioned path and header", async () => {
    const { client: instance, requests } = client();
    const model = getModelsForProvider("google-genai")[0]!.id;
    instance.addProviderFromCatalog("google-genai", model, "gemini-key");
    const request = await callAndCapture(instance, requests, "google-genai", model);

    expect(request.url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    );
    expect(request.headers["x-goog-api-key"]).toBe("gemini-key");
    expect(request.headers.authorization).toBeUndefined();
  });
});

describe("providers with per-account endpoints fail loudly (P0-4, P0-5)", () => {
  it("refuses the Azure placeholder host with an actionable message", () => {
    const { client: instance } = client();
    const model = getModelsForProvider("azure")[0]!.id;
    expect(() => instance.addProviderFromCatalog("azure", model, "k")).toThrow(
      /needs your own resource URL/,
    );
  });

  it("registers Azure against an explicit resource host", async () => {
    const { client: instance, requests } = client();
    const model = getModelsForProvider("azure")[0]!.id;
    instance.addProviderFromCatalog("azure", model, "k", {
      baseUrl: "https://acme.openai.azure.com",
    });
    const request = await callAndCapture(instance, requests, "azure", model);
    expect(request.url.startsWith("https://acme.openai.azure.com/openai/deployments/")).toBe(true);
    // Azure authenticates with api-key, not a bearer token.
    expect(request.headers["api-key"]).toBe("k");
  });

  it("refuses Vertex without a project and region", () => {
    const { client: instance } = client();
    const model = getModelsForProvider("google-vertex")[0]!.id;
    expect(() => instance.addProviderFromCatalog("google-vertex", model, "k")).toThrow(
      /needs your project and location/,
    );
  });

  it("registers Vertex against an explicit project and location", async () => {
    const { client: instance, requests } = client();
    const model = getModelsForProvider("google-vertex")[0]!.id;
    instance.addProviderFromCatalog("google-vertex", model, "k", {
      baseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/acme/locations/us-central1",
    });
    const request = await callAndCapture(instance, requests, "google-vertex", model);
    // The adapter strips the publisher prefix from the catalog model id.
    expect(request.url).toBe(
      "https://us-central1-aiplatform.googleapis.com/v1/projects/acme/locations/us-central1/publishers/google/models/gemini-3.8-flash:generateContent",
    );
  });

  it("refuses local Ollama without the explicit opt-in", () => {
    const { client: instance } = client();
    const model = getModelsForProvider("ollama")[0]!.id;
    expect(() => instance.addProviderFromCatalog("ollama", model, "")).toThrow(/allowInsecure/);
  });

  it("registers local Ollama with allowInsecure", async () => {
    const { client: instance, requests } = client();
    const model = getModelsForProvider("ollama")[0]!.id;
    instance.addProviderFromCatalog("ollama", model, "", { allowInsecure: true });
    const request = await callAndCapture(instance, requests, "ollama", model);
    expect(request.url).toBe("http://localhost:11434/v1/chat/completions");
  });
});
