import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { AnthropicAdapter } from "../src/adapters/anthropic.js";
import { getProviderCatalog } from "../src/catalog/index.js";
import type { Transport } from "../src/transport/transport.js";
import type { ProviderConfig } from "../src/types/providers.js";

describe("Anthropic connection", () => {
  it("catalog base URL includes the /v1 Messages API root", () => {
    expect(getProviderCatalog("anthropic")?.baseUrl).toBe("https://api.anthropic.com/v1");
  });

  it("sends a real HTTP request to /v1/messages and returns all text blocks", async () => {
    let captured: {
      url?: string;
      headers?: Record<string, string | string[] | undefined>;
      body?: string;
    } = {};

    const server = createServer((request, response) => {
      captured.url = request.url;
      captured.headers = request.headers;
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        captured.body = body;
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            id: "msg_1",
            type: "message",
            role: "assistant",
            content: [
              { type: "text", text: "hello " },
              { type: "text", text: "world" },
            ],
            stop_reason: "end_turn",
            usage: { input_tokens: 12, output_tokens: 3 },
          }),
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const provider: ProviderConfig = {
      name: "anthropic",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      authentication: { type: "bearer", apiKey: "test-key" },
      adapter: "anthropic",
      models: [],
    };
    const transport: Transport = {
      async request(url, init) {
        const headers = new Headers();
        for (const [name, value] of Object.entries(init.headers ?? {})) {
          if (value !== undefined) headers.set(name, value);
        }
        return fetch(url, {
          method: init.method,
          headers,
          body: init.body,
          signal: init.signal,
        });
      },
      async stream() {
        throw new Error("unused");
      },
      abort() {},
    };

    try {
      const adapter = new AnthropicAdapter({ provider, transport });
      let usage: { inputTokens?: number; outputTokens?: number } | undefined;
      const text = await adapter.complete({
        model: "claude-test",
        messages: [
          { role: "system", content: "Be brief" },
          { role: "user", content: "hi" },
        ],
        onUsage: (reported) => {
          usage = reported;
        },
      });

      expect(captured.url).toBe("/v1/messages");
      expect(captured.headers?.["x-api-key"]).toBe("test-key");
      expect(captured.headers?.["anthropic-version"]).toBe("2023-06-01");
      expect(captured.headers?.authorization).toBeUndefined();

      const body = JSON.parse(captured.body ?? "{}");
      expect(body.system).toBe("Be brief");
      expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
      expect(body.max_tokens).toBe(4096);
      expect(body.stream).toBe(false);

      expect(text).toBe("hello world");
      expect(usage).toEqual({ inputTokens: 12, outputTokens: 3 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});