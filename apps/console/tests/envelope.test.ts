import { beforeEach, describe, expect, it } from "vitest";
import {
  generateDek,
  openSecret,
  sealSecret,
  unwrapDek,
  wrapDek,
} from "../src/crypto/envelope";

const workspaceId = "0b9c1f0e-2a4d-4c7b-9e21-6f8a3d5b7c01";

describe("envelope encryption", () => {
  beforeEach(() => {
    process.env.HILBRAS_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  it("wraps and unwraps a workspace DEK", () => {
    const dek = generateDek();
    const wrapped = wrapDek(dek, workspaceId);
    expect(wrapped.startsWith("v1.")).toBe(true);
    expect(unwrapDek(wrapped, workspaceId).equals(dek)).toBe(true);
  });

  it("binds the wrapped DEK to its workspace", () => {
    const wrapped = wrapDek(generateDek(), workspaceId);
    expect(() =>
      unwrapDek(wrapped, "7c2e4a10-9b3d-4f6a-8c15-2d9e7b4a6f30"),
    ).toThrow();
  });

  it("seals and opens a provider secret without leaking plaintext", () => {
    const dek = generateDek();
    const sealed = sealSecret("sk-live-secret-value", dek);
    expect(sealed).not.toContain("sk-live");
    expect(openSecret(sealed, dek)).toBe("sk-live-secret-value");
  });

  it("rejects tampered ciphertext", () => {
    const dek = generateDek();
    const sealed = sealSecret("secret", dek);
    const [version, iv, ciphertext, tag] = sealed.split(".");
    const flipped = Buffer.from(ciphertext, "base64url");
    flipped[0] ^= 1;
    expect(() =>
      openSecret(
        [version, iv, flipped.toString("base64url"), tag].join("."),
        dek,
      ),
    ).toThrow();
  });

  it("requires a 32-byte master key", () => {
    process.env.HILBRAS_MASTER_KEY = Buffer.alloc(16, 1).toString("base64");
    expect(() => wrapDek(generateDek(), workspaceId)).toThrow();
  });
});
