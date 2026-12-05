import { CreateApiKeyResponse } from "@hilbras/protocol";
import { describe, expect, it } from "vitest";
import { generateApiKey, hashApiKey } from "../src/keys/service";

describe("api key generation", () => {
  it("produces a secret accepted by the protocol", () => {
    const { secret } = generateApiKey();
    expect(CreateApiKeyResponse.shape.secret.safeParse(secret).success).toBe(true);
  });

  it("produces a lookup prefix accepted by the protocol", () => {
    const { prefix } = generateApiKey("test");
    expect(prefix).toMatch(/^hb_test_[a-z0-9]{6}$/);
  });

  it("hashes deterministically to 64 hex characters", () => {
    const { secret, hash } = generateApiKey();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(secret)).toBe(hash);
  });

  it("does not repeat secrets", () => {
    const secrets = new Set(
      Array.from({ length: 100 }, () => generateApiKey().secret),
    );
    expect(secrets.size).toBe(100);
  });
});
