import { describe, expect, it } from "vitest";
import { rewriteNodeImports } from "../src/index.js";

describe("rewriteNodeImports", () => {
  it("splits node-only names from the root import", () => {
    const input = `import { HilbrasClient, loadConfig, RequestSigner } from "@hilbras/sdk";`;
    expect(rewriteNodeImports(input)).toBe(
      `import { HilbrasClient } from "@hilbras/sdk";\nimport { loadConfig, RequestSigner } from "@hilbras/sdk/node";`,
    );
  });

  it("moves type specifiers and aliases", () => {
    const input = `import type { RequestSignerConfig, OpenTelemetryConfig } from "@hilbras/sdk";`;
    expect(rewriteNodeImports(input)).toBe(
      `import type { RequestSignerConfig, OpenTelemetryConfig } from "@hilbras/sdk/node";`,
    );
  });

  it("leaves pure root imports untouched", () => {
    const input = `import { HilbrasClient, WebCryptoRequestSigner } from "@hilbras/sdk";`;
    expect(rewriteNodeImports(input)).toBe(input);
  });

  it("handles several imports in one file", () => {
    const input = [
      `import { loadConfig } from "@hilbras/sdk";`,
      `import { HilbrasClient } from "@hilbras/sdk";`,
    ].join("\n");
    expect(rewriteNodeImports(input)).toBe(
      [
        `import { loadConfig } from "@hilbras/sdk/node";`,
        `import { HilbrasClient } from "@hilbras/sdk";`,
      ].join("\n"),
    );
  });
});
