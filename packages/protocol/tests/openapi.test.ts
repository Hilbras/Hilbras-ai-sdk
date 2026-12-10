import { describe, expect, it } from "vitest";
import { createOpenAPIDocument } from "../src/openapi.js";

describe("OpenAPI document", () => {
  const doc = createOpenAPIDocument();

  it("targets OpenAPI 3.1", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(["/v1/models", "/v1/chat/completions", "/api/keys"]),
    );
  });

  it("emits JSON Schema 2020-12 components", () => {
    const apiKey = doc.components.schemas.ApiKey as {
      type?: string;
      properties?: Record<string, unknown>;
    };
    expect(apiKey.type).toBe("object");
    expect(apiKey.properties?.id).toBeDefined();
    expect(doc.components.schemas.ChatCompletionRequest).toBeDefined();
  });

  it("declares bearer authentication", () => {
    expect(doc.components.securitySchemes.bearerAuth).toMatchObject({
      type: "http",
      scheme: "bearer",
    });
  });
});
