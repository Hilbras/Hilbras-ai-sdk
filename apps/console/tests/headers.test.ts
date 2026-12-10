import { describe, expect, it } from "vitest";
import config from "../next.config";

describe("console security headers", () => {
  it("applies a strict header set to every route", async () => {
    const groups = await config.headers?.();
    expect(groups?.[0]?.source).toBe("/(.*)");
    const keys = groups?.[0]?.headers.map((header) => header.key) ?? [];
    expect(keys).toEqual(
      expect.arrayContaining([
        "Strict-Transport-Security",
        "X-Content-Type-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Cross-Origin-Opener-Policy",
        "Cross-Origin-Resource-Policy",
        "Content-Security-Policy",
      ]),
    );
  });

  it("forbids framing and base-uri overrides", async () => {
    const groups = await config.headers?.();
    const csp = groups?.[0]?.headers.find(
      (header) => header.key === "Content-Security-Policy",
    )?.value;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-src 'none'");
  });
});
