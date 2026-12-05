import { describe, expect, it } from "vitest";
import {
  CreateApiKeyResponse,
  ProblemDetailsSchema,
  UsageEventSchema,
  WorkspaceSchema,
} from "../src/index.js";

const now = "2026-12-05T10:00:00.000Z";
const workspaceId = "ws_0123456789abcdef01234567";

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
      id: "key_0123456789abcdef01234567",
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
      id: "use_0123456789abcdef01234567",
      workspaceId,
      apiKeyId: "key_0123456789abcdef01234567",
      requestId: "req_0123456789abcdef01234567",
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
      type: "https://hilbras.dev/errors/rate-limited",
      title: "Rate limited",
    };
    expect(ProblemDetailsSchema.parse({ ...base, status: 429 }).status).toBe(429);
    expect(() => ProblemDetailsSchema.parse({ ...base, status: 399 })).toThrow();
  });
});
