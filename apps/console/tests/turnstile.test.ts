import { describe, expect, it, vi } from "vitest";
import { verifyTurnstile } from "../src/auth/turnstile";

const json = (success: boolean) =>
  new Response(JSON.stringify({ success }), { status: 200 });

describe("verifyTurnstile", () => {
  it("is disabled when no secret is configured", async () => {
    expect(await verifyTurnstile(undefined, { secret: "" })).toBe(true);
  });

  it("rejects a missing token when enabled", async () => {
    expect(await verifyTurnstile(undefined, { secret: "s" })).toBe(false);
  });

  it("accepts a successful challenge", async () => {
    const fetchImpl = vi.fn(async () => json(true));
    expect(await verifyTurnstile("token", { secret: "s", fetchImpl })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("rejects a failed challenge and network errors", async () => {
    expect(await verifyTurnstile("token", { secret: "s", fetchImpl: async () => json(false) })).toBe(false);
    expect(
      await verifyTurnstile("token", {
        secret: "s",
        fetchImpl: async () => {
          throw new Error("offline");
        },
      }),
    ).toBe(false);
  });

  it("fails closed in production when no secret is configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("HILBRAS_DISABLE_TURNSTILE", "");
    try {
      expect(await verifyTurnstile("token")).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("honours an explicit production opt-out", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("HILBRAS_DISABLE_TURNSTILE", "true");
    try {
      expect(await verifyTurnstile("token")).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
