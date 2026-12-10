import { describe, expect, it } from "vitest";
import { matchesHash, parseApiKey } from "../src/auth/api-key";
import { generateApiKey, hashApiKey } from "../src/keys/service";

describe("api key authentication primitives", () => {
  it("extracts the lookup prefix from valid secrets", () => {
    const { secret, prefix } = generateApiKey();
    expect(parseApiKey(secret)).toBe(prefix);
  });

  it("rejects malformed secrets", () => {
    expect(parseApiKey("hb_live_abc_short")).toBeNull();
    expect(parseApiKey("sk_live_abcdef_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect(parseApiKey("")).toBeNull();
  });

  it("matches the stored hash in constant time", () => {
    const { secret, hash } = generateApiKey();
    expect(matchesHash(secret, hash)).toBe(true);
    expect(matchesHash(`${secret}x`, hash)).toBe(false);
    expect(matchesHash(secret, hashApiKey("other"))).toBe(false);
  });
});
