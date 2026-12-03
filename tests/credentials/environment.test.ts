/**
 * @hilbras/sdk — tests/credentials/environment.test.ts
 *
 * Regression tests for the v4.0.0–v4.0.3 environment-credential regression.
 *
 * The browser-isolation guard checked `typeof navigator !== "undefined"`.
 * Node 21+ defines a global `navigator`, so environment credentials were
 * rejected on every modern Node server — the exact runtime that is supposed to
 * read them. These tests pin the behaviour to *host runtime detection* instead
 * of the presence of incidental web globals.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCredentialProvider,
  DefaultCredentialProvider,
} from "../../src/credentials/provider.js";
import {
  isBrowserRuntime,
  isServerRuntime,
  hasAmbientEnvironment,
} from "../../src/utils/runtime.js";

describe("runtime detection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("recognises the real Node runtime under vitest", () => {
    expect(isServerRuntime()).toBe(true);
    expect(isBrowserRuntime()).toBe(false);
    expect(hasAmbientEnvironment()).toBe(true);
  });

  it("does not treat a global navigator as a browser signal", () => {
    // This is the exact condition that broke v4.0.0-v4.0.3: Node 21+ defines
    // navigator, so any check on it misfires on the server.
    vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
    expect(isBrowserRuntime()).toBe(false);
    expect(hasAmbientEnvironment()).toBe(true);
  });

  it("still detects a real browser context", () => {
    vi.stubGlobal("process", undefined);
    vi.stubGlobal("document", { createElement: () => ({}) });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0" });
    expect(isBrowserRuntime()).toBe(true);
    expect(hasAmbientEnvironment()).toBe(false);
  });
});

describe("environment credentials", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.HILBRAS_TEST_API_KEY;
  });

  it("resolves an environment credential on Node", async () => {
    process.env.HILBRAS_TEST_API_KEY = "sk-from-environment";
    const provider = new DefaultCredentialProvider();
    await expect(
      provider.resolve({ type: "environment", variable: "HILBRAS_TEST_API_KEY" }),
    ).resolves.toBe("sk-from-environment");
  });

  it("still resolves when a global navigator exists (Node 21+ shape)", async () => {
    process.env.HILBRAS_TEST_API_KEY = "sk-node-21";
    vi.stubGlobal("navigator", { userAgent: "Node.js/22" });
    const provider = getCredentialProvider();
    await expect(
      provider.resolve({ type: "environment", variable: "HILBRAS_TEST_API_KEY" }),
    ).resolves.toBe("sk-node-21");
  });

  it("refuses to expose the environment in a browser context", async () => {
    process.env.HILBRAS_TEST_API_KEY = "sk-should-not-leak";
    vi.stubGlobal("process", undefined);
    vi.stubGlobal("document", { createElement: () => ({}) });
    const provider = new DefaultCredentialProvider();
    await expect(
      provider.resolve({ type: "environment", variable: "HILBRAS_TEST_API_KEY" }),
    ).rejects.toThrow(/browser runtimes/);
  });

  it("reports a missing variable rather than returning undefined", async () => {
    const provider = new DefaultCredentialProvider();
    await expect(
      provider.resolve({ type: "environment", variable: "HILBRAS_TEST_API_KEY" }),
    ).rejects.toThrow(/is not set/);
  });
});
