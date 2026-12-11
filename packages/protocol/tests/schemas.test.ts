import { describe, expect, it } from "vitest";
import {
  CreateApiKeyResponse,
  ProblemDetailsSchema,
  UsageEventSchema,
  WorkspaceSchema,
} from "../src/index.js";

const now = "2026-12-05T10:00:00.000Z";
const workspaceId = "0b9c1f0e-2a4d-4c7b-9e21-6f8a3d5b7c01";

describe("protocol schemas", () => {
  it("parses a workspace with defaults", () => {
    const workspace = WorkspaceSchema.parse({
      id: workspaceId,
      name: "Acme",
      slug: "acme",
      createdAt: now,
    });
    expect(workspace.plan).toBe("free");
  });

  it("rejects malformed ids and slugs", () => {
    expect(() =>
      WorkspaceSchema.parse({
        id: "ws_bad",
        name: "Acme",
        slug: "Acme Inc",
        createdAt: now,
      }),
    ).toThrow();
  });

  it("requires a full one-time secret in the create-key response", () => {
    const key = {
      id: "7c2e4a10-9b3d-4f6a-8c15-2d9e7b4a6f30",
      workspaceId,
      name: "prod",
      prefix: "hb_live_abc123",
      scopes: ["chat"],
      createdAt: now,
    };

    expect(
      CreateApiKeyResponse.parse({
        key,
        secret: "hb_live_abc123_abcdefghijklmnopqrstuvwxyzABCDEF",
      }).secret,
    ).toContain("hb_live_abc123_");
    expect(() => CreateApiKeyResponse.parse({ key, secret: "hb_live_abc123" })).toThrow();
  });

  it("parses a usage event", () => {
    const event = UsageEventSchema.parse({
      id: "3f8a2c61-7d4e-4b90-a6c2-5e1f8d3b9a72",
      workspaceId,
      apiKeyId: "7c2e4a10-9b3d-4f6a-8c15-2d9e7b4a6f30",
      requestId: "req_0123456789abcdef",
      provider: "openai",
      model: "gpt-5",
      inputTokens: 10,
      outputTokens: 20,
      costUsd: 0.0012,
      latencyMs: 340,
      status: "success",
      createdAt: now,
    });
    expect(event.inputTokens + event.outputTokens).toBe(30);
  });

  it("enforces RFC 9457 status ranges", () => {
    const base = {
      type: "https://sdk.hilbras.com/errors/rate-limited",
      title: "Rate limited",
    };
    expect(ProblemDetailsSchema.parse({ ...base, status: 429 }).status).toBe(429);
    expect(() => ProblemDetailsSchema.parse({ ...base, status: 399 })).toThrow();
  });
});
