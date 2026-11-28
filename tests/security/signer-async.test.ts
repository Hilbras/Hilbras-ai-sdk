/**
 * @hilbras/sdk — tests/security/signer-async.test.ts
 *
 * v4.0.0 WebCrypto hybrid signing: `signAsync()` must produce byte-for-byte
 * the same signature as the sync `sign()` in every profile, with a string or
 * byte-array body, including the derived content digest.
 */

import { describe, expect, it } from "vitest";
import { RequestSigner } from "../../src/security/request-signer.js";

const URL_ = "https://api.example.com/v1/chat/completions";
const BODY = JSON.stringify({ messages: [{ role: "user", content: "hello 🌍" }] });

describe("RequestSigner.signAsync (v4 WebCrypto path)", () => {
  for (const profile of ["v1", "v2"] as const) {
    it(`matches sync sign() in ${profile} with a string body`, async () => {
      const signer = new RequestSigner({ secret: "test-secret", profile, keyId: "k1" });
      const req = { method: "POST", body: BODY, timestamp: "Wed, 01 Jan 2025 00:00:00 GMT", nonce: "fixed-nonce" };
      const sync = signer.sign(URL_, req);
      const asyncResult = await signer.signAsync(URL_, req);
      expect(asyncResult.signature).toBe(sync.signature);
      expect(asyncResult.signatureInput).toBe(sync.signatureInput);
      expect(asyncResult.headers["date"]).toBe(sync.headers["date"]);
    });

    it(`matches sync sign() in ${profile} with a byte body`, async () => {
      const signer = new RequestSigner({ secret: "test-secret", profile, keyId: "k1" });
      const bytes = new TextEncoder().encode(BODY);
      const req = { method: "POST", body: bytes, timestamp: "Wed, 01 Jan 2025 00:00:00 GMT", nonce: "fixed-nonce" };
      expect((await signer.signAsync(URL_, req)).signature).toBe(signer.sign(URL_, req).signature);
    });
  }

  it("defaults to profile v2", () => {
    expect(new RequestSigner({ secret: "s" }).profile).toBe("v2");
  });
});
