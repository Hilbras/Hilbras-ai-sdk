/**
 * Regression tests for the RBAC hardening fixes:
 * - N-10: Object.prototype names must not resolve as unrestricted roles.
 * - N-11: the URL-derived provider is authoritative over a body field.
 * - N-9: a declared maxTokensPerRequest fails closed when max_tokens is absent.
 * - Provider cannot be injected through provider extras.
 */
import { describe, expect, it } from "vitest";
import { createRBACMiddleware } from "../../src/security/rbac.js";
import { mergeExtraParams } from "../../src/adapters/extra.js";
import type { MiddlewareContext } from "../../src/middleware/middleware.js";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

function makeCtx(body: unknown, url = OPENAI_URL): MiddlewareContext {
  return {
    url,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    next: async () => new Response("ok", { status: 200 }),
  };
}

describe("RBAC prototype-chain role lookup", () => {
  for (const name of ["__proto__", "constructor", "toString"]) {
    it(`denies role name ${name} under strict enforcement`, async () => {
      const mw = createRBACMiddleware(
        { roles: {}, defaultRole: "missing", enforcement: "strict" },
        () => name,
      );
      const res = await mw(makeCtx({ model: "gpt-4o" }));
      expect(res.status).toBe(403);
    });
  }

  it("still allows a real role defined with an own property", async () => {
    const mw = createRBACMiddleware(
      { roles: { viewer: { name: "viewer", allowedModels: ["gpt-4o"] } }, defaultRole: "viewer", enforcement: "strict" },
      () => "viewer",
    );
    const res = await mw(makeCtx({ model: "gpt-4o" }));
    expect(res.status).toBe(200);
  });
});

describe("RBAC provider identity", () => {
  it("uses the URL-derived provider instead of a body field", async () => {
    const mw = createRBACMiddleware(
      { roles: { viewer: { name: "viewer", allowedProviders: ["openai"] } }, defaultRole: "viewer", enforcement: "strict" },
      () => "viewer",
      { resolveProviderByUrl: () => "openai" },
    );
    const res = await mw(makeCtx({ provider: "anthropic", model: "gpt-4o" }));
    expect(res.status).toBe(200);
  });

  it("denies when the URL-derived provider is disallowed even if the body names an allowed one", async () => {
    const mw = createRBACMiddleware(
      { roles: { viewer: { name: "viewer", allowedProviders: ["openai"] } }, defaultRole: "viewer", enforcement: "strict" },
      () => "viewer",
      { resolveProviderByUrl: () => "anthropic" },
    );
    const res = await mw(makeCtx({ provider: "openai", model: "gpt-4o" }));
    expect(res.status).toBe(403);
  });

  it("rejects provider injection through provider extras", () => {
    expect(() => mergeExtraParams({}, { provider: "openai" })).toThrow(/reserved field/);
  });
});

describe("RBAC maxTokensPerRequest", () => {
  const config = {
    roles: { viewer: { name: "viewer", maxTokensPerRequest: 100 } },
    defaultRole: "viewer",
    enforcement: "strict" as const,
  };

  it("denies when the body omits max_tokens", async () => {
    const mw = createRBACMiddleware(config, () => "viewer");
    const res = await mw(makeCtx({ model: "gpt-4o" }));
    expect(res.status).toBe(403);
  });

  it("allows a request within the cap", async () => {
    const mw = createRBACMiddleware(config, () => "viewer");
    const res = await mw(makeCtx({ model: "gpt-4o", max_tokens: 50 }));
    expect(res.status).toBe(200);
  });
});
