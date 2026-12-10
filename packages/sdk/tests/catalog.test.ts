import { describe, expect, it } from "vitest";
import { HilbrasClient } from "../src/client/client.js";
import { listProviders } from "../src/catalog/index.js";

describe("provider catalog integration", () => {
  it("accepts a provider id case-insensitively and registers under the id", () => {
    const client = new HilbrasClient();
    // A case variant of the catalog id is accepted, but the registry key is the
    // canonical lowercase id, so `complete({ provider: "openai" })` resolves
    // (review P0-1). The display name becomes a label.
    const registeredName = client.addProviderFromCatalog("OpenAI", "gpt-4o", "test-key");
    expect(registeredName).toBe("openai");
    expect(client.getProvider("openai")?.baseUrl).toBe("https://api.openai.com/v1");
    expect(client.getProvider("openai")?.label).toBe("OpenAI");
    expect(listProviders()).toContain("openai");
  });
});
