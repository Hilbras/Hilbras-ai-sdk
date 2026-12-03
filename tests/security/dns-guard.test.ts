/**
 * @hilbras/sdk — tests/security/dns-guard.test.ts
 *
 * v4.0.0 opt-in DNS-resolution guard: resolvers must be checked against the
 * same private/link-local rules as literal addresses, and every answer must
 * be checked (not just the first).
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { validateResolvedHostname } from "../../src/security/dns-guard.js";

describe("validateResolvedHostname (DNS-time SSRF guard)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts a hostname resolving only to public addresses", async () => {
    vi.stubGlobal("crypto", globalThis.crypto);
    // Use a fake dns module via module mocking of node:dns/promises.
    vi.doMock("node:dns/promises", () => ({
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
      ],
    }));
    const result = await validateResolvedHostname("example.com");
    expect(result.ok).toBe(true);
    expect(result.addresses).toHaveLength(2);
    vi.doUnmock("node:dns/promises");
  });

  it("rejects a hostname whose ANY answer is private — even after a public one", async () => {
    vi.doMock("node:dns/promises", () => ({
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.1", family: 4 },
      ],
    }));
    const result = await validateResolvedHostname("rebinding.test");
    expect(result.ok).toBe(false);
    expect(result.blocked).toContain("10.0.0.1");
    vi.doUnmock("node:dns/promises");
  });

  it("rejects NAT64-encoded metadata addresses from a resolver", async () => {
    vi.doMock("node:dns/promises", () => ({
      lookup: async () => [{ address: "64:ff9b::a9fe:a9fe", family: 6 }],
    }));
    const result = await validateResolvedHostname("nat64.test");
    expect(result.ok).toBe(false);
    expect(result.blocked).toContain("64:ff9b::a9fe:a9fe");
    vi.doUnmock("node:dns/promises");
  });

  it("reports resolution failures as blocked rather than silently passing", async () => {
    vi.doMock("node:dns/promises", () => ({
      lookup: async () => {
        throw new Error("ENOTFOUND");
      },
    }));
    const result = await validateResolvedHostname("broken.test");
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/ENOTFOUND/);
    vi.doUnmock("node:dns/promises");
  });
});
