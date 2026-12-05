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
});
