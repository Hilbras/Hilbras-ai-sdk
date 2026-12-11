/**
 * @hilbras/sdk — Second review: catalog and multi-modal validation
 *
 * Regression tests for the items in the 5.1.0 open-items review:
 *   1. unlisted model ids (Ollama/Hugging Face custom models) were rejected
 *   3. Bedrock left the `{region}` placeholder in the hostname
 *   4. Vertex could build `/projects//locations/...`
 *   5. Azure deployment and api-version could not be set
 *   6. five shipped adapters had no catalog entry
 *   7. multi-modal calls with a missing field threw a raw TypeError
 *   8. addProvider missing `adapter` reported `No adapter registered for "undefined"`
 */
import { describe, expect, it } from "vitest";
import { HilbrasClient } from "../src/client/client.js";
import { getModelsForProvider, getProviderCatalog, listProviders } from "../src/catalog/index.js";
import { getDefaultAdapterRegistry } from "../src/providers/adapter-registry.js";
import type { Transport } from "../src/transport/transport.js";
import { RequestValidationError, ConfigurationError } from "../src/errors/index.js";

interface Captured {
  url: string;
  headers: Record<string, string>;
  body?: string;
}

function recorder(): { transport: Transport; requests: Captured[] } {
  const requests: Captured[] = [];
  const transport: Transport = {
    async request(url, init) {
      requests.push({
        url,
        headers: { ...(init.headers as Record<string, string>) },
        body: typeof init.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ choices: [], content: [], data: [], results: [] }), {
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

function makeClient(): { client: HilbrasClient; requests: Captured[] } {
  const { transport, requests } = recorder();
  return {
    client: new HilbrasClient({ transport, allowPrivateNetwork: true, allowInsecureUrls: true }),
    requests,
  };
}

describe("unlisted model ids (item 1)", () => {
  it("registers a custom Ollama model with allowUnknownModel", async () => {
    const { client, requests } = makeClient();
    client.addProviderFromCatalog("ollama", "my-local-model:7b", "", {
      allowInsecure: true,
      allowUnknownModel: true,
      contextWindow: 32_000,
    });

    const registered = client.getProvider("ollama");
    expect(registered?.models[0]?.id).toBe("my-local-model:7b");
    expect(registered?.models[0]?.contextWindow).toBe(32_000);

    await client.complete({
      provider: "ollama",
      model: "my-local-model:7b",
      messages: [{ role: "user", content: "hi" }],
    } as never);
    expect(requests.at(-1)?.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(JSON.parse(String(requests.at(-1)?.body))).toMatchObject({ model: "my-local-model:7b" });
  });

  it("registers a custom Hugging Face repository id", async () => {
    const { client, requests } = makeClient();
    client.addProviderFromCatalog("huggingface", "acme/private-model", "hf", {
      allowUnknownModel: true,
    });
    await client.complete({
      provider: "huggingface",
      model: "acme/private-model",
      messages: [{ role: "user", content: "hi" }],
    } as never);
    expect(JSON.parse(String(requests.at(-1)?.body))).toMatchObject({ model: "acme/private-model" });
  });

  it("still rejects an unlisted id without the opt-in, and says how to allow it", () => {
    const { client } = makeClient();
    expect(() => client.addProviderFromCatalog("ollama", "my-local-model:7b", "", { allowInsecure: true })).toThrow(
      /allowUnknownModel/,
    );
  });
});

describe("Bedrock region template (item 3)", () => {
  it("refuses to register a host that still contains {region}", () => {
    const { client } = makeClient();
    const model = getModelsForProvider("bedrock")[0]!.id;
    expect(() =>
      client.addProviderFromCatalog("bedrock", model, "secret", {
        extraHeaders: { "x-aws-access-key-id": "AKIA" },
      }),
    ).toThrow(/needs an AWS region/);
  });

  it("substitutes the region from options", async () => {
    const { client, requests } = makeClient();
    const model = getModelsForProvider("bedrock")[0]!.id;
    client.addProviderFromCatalog("bedrock", model, "secret", {
      region: "eu-west-1",
      extraHeaders: { "x-aws-access-key-id": "AKIA" },
    });
    expect(client.getProvider("bedrock")?.baseUrl).not.toContain("{");

    await client.complete({ provider: "bedrock", model, messages: [{ role: "user", content: "hi" }] } as never);
    expect(requests.at(-1)?.url).not.toContain("{");
    expect(requests.at(-1)?.url).toContain("bedrock-runtime.eu-west-1.amazonaws.com");
  });

  it("also takes the region from x-aws-region", () => {
    const { client } = makeClient();
    const model = getModelsForProvider("bedrock")[0]!.id;
    client.addProviderFromCatalog("bedrock", model, "secret", {
      extraHeaders: { "x-aws-access-key-id": "AKIA", "x-aws-region": "us-west-2" },
    });
    expect(client.getProvider("bedrock")?.baseUrl).toBe(
      "https://bedrock-runtime.us-west-2.amazonaws.com",
    );
  });
});

describe("Vertex project segment (item 4)", () => {
  it("rejects a base URL without a project", () => {
    const { client } = makeClient();
    const model = getModelsForProvider("google-vertex")[0]!.id;
    expect(() =>
      client.addProviderFromCatalog("google-vertex", model, "k", {
        baseUrl: "https://us-central1-aiplatform.googleapis.com",
      }),
    ).toThrow(/needs your project and location/);
  });

  it("accepts a base URL with project and location", async () => {
    const { client, requests } = makeClient();
    const model = getModelsForProvider("google-vertex")[0]!.id;
    client.addProviderFromCatalog("google-vertex", model, "k", {
      baseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/acme/locations/us-central1",
    });
    await client.complete({ provider: "google-vertex", model, messages: [{ role: "user", content: "hi" }] } as never);
    expect(requests.at(-1)?.url).not.toContain("/projects//");
    expect(requests.at(-1)?.url).toContain("/projects/acme/");
  });
});

describe("Azure deployment and api-version (item 5)", () => {
  it("honours an explicit deployment name and api-version", async () => {
    const { client, requests } = makeClient();
    const model = getModelsForProvider("azure")[0]!.id;
    client.addProviderFromCatalog("azure", model, "k", {
      baseUrl: "https://acme.openai.azure.com",
      deployment: "prod-gpt4o",
      apiVersion: "2025-01-01-preview",
    });

    await client.complete({ provider: "azure", model, messages: [{ role: "user", content: "hi" }] } as never);
    const url = requests.at(-1)?.url ?? "";
    expect(url).toContain("/openai/deployments/prod-gpt4o/chat/completions");
    expect(url).toContain("api-version=2025-01-01-preview");
    expect(url).not.toContain(model);
  });
});

describe("catalog coverage of shipped adapters (item 6)", () => {
  it("every built-in adapter either has a catalog entry or is manual-only", () => {
    // Adapters that are building blocks rather than services, or that share
    // another provider's endpoint, are registered manually.
    const manualOnly = new Set(["extra", "openai-compatible", "cohere", "text-tool-call-parser"]);
    /*
     * Compare against the adapters each catalog entry *declares*, not the
     * provider ids. `fal` is the provider id and `fal-video` its adapter, so
     * comparing ids made a correctly-backed adapter look orphaned — the test
     * was encoding the assumption that provider id equals adapter id.
     */
    const catalogAdapters = new Set<string>();
    for (const id of listProviders()) {
      const entry = getProviderCatalog(id);
      for (const adapter of entry?.adapters ?? []) catalogAdapters.add(adapter);
      catalogAdapters.add(id);
    }

    const missing = getDefaultAdapterRegistry()
      .list()
      .filter((adapterId) => !manualOnly.has(adapterId) && !catalogAdapters.has(adapterId));

    expect(missing).toEqual([]);
  });

  it("the five previously orphaned providers are reachable by id", () => {
    for (const id of ["mistral", "cerebras", "deepinfra", "perplexity", "cohere-rerank"]) {
      expect(listProviders()).toContain(id);
    }
  });
});

describe("multi-modal field validation (item 7)", () => {
  it("transcribe names the missing file field", async () => {
    const { client } = makeClient();
    client.addProviderFromCatalog("deepgram", "nova-2", "k");

    await expect(
      client.transcribe({ provider: "deepgram", model: "nova-2", audio: new Uint8Array([1, 2, 3]) } as never),
    ).rejects.toBeInstanceOf(RequestValidationError);

    await expect(
      client.transcribe({ provider: "deepgram", model: "nova-2" } as never),
    ).rejects.toThrow(/"file"/);
  });

  it("embed names the missing input field", async () => {
    const { client } = makeClient();
    client.addProviderFromCatalog("openai", "text-embedding-3-small", "k", { allowUnknownModel: true });
    await expect(client.embed({ provider: "openai", model: "m" } as never)).rejects.toThrow(/"input"/);
  });

  it("generateImage names the missing prompt field", async () => {
    const { client } = makeClient();
    client.addProviderFromCatalog("openai", "dall-e-3", "k", { allowUnknownModel: true });
    await expect(client.generateImage({ provider: "openai", model: "m" } as never)).rejects.toThrow(
      /"prompt"/,
    );
  });

  it("accepts a Uint8Array file for transcribe", async () => {
    const { client, requests } = makeClient();
    client.addProviderFromCatalog("deepgram", "nova-2", "k");
    await client.transcribe({
      provider: "deepgram",
      model: "nova-2",
      file: new Uint8Array([1, 2, 3]),
    } as never);
    expect(requests.at(-1)?.url).toContain("api.deepgram.com");
  });
});

describe("addProvider field validation (item 8)", () => {
  it("names the missing adapter and lists the registered ones", () => {
    const { client } = makeClient();
    expect(() =>
      client.addProvider({
        name: "local",
        baseUrl: "http://localhost:11434/v1",
        authentication: { type: "none" },
        models: [],
        allowInsecure: true,
      } as never),
    ).toThrow(/missing adapter/);
  });

  it("names every missing identifying field", () => {
    const { client } = makeClient();
    expect(() => client.addProvider({} as never)).toThrow(
      /missing name, adapter, baseUrl, models/,
    );
  });

  it("still accepts a valid provider", () => {
    const { client } = makeClient();
    expect(() =>
      client.addProvider({
        name: "local",
        baseUrl: "http://localhost:11434/v1",
        authentication: { type: "none" },
        adapter: "ollama",
        allowInsecure: true,
        models: [{ id: "m", contextWindow: 4096, capabilities: {} as never }],
      }),
    ).not.toThrow();
  });
});

describe("validation errors are typed", () => {
  it("multi-modal validation uses RequestValidationError, not TypeError", async () => {
    const { client } = makeClient();
    client.addProviderFromCatalog("deepgram", "nova-2", "k");
    let error: unknown;
    try {
      await client.transcribe({ provider: "deepgram", model: "nova-2" } as never);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(RequestValidationError);
    expect(error).not.toBeInstanceOf(TypeError);
    expect((error as RequestValidationError).status).toBe(400);
  });
});
