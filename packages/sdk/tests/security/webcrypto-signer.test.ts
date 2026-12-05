import { describe, expect, it } from "vitest";
import { WebCryptoRequestSigner } from "../../src/security/request-signer-core.js";
import { RequestSigner } from "../../src/security/request-signer.js";

const base = {
  secret: "test-secret-key",
  keyId: "key-1",
  headers: ["date", "content-type"],
  now: () => Date.parse("2026-01-01T00:00:00Z"),
  nonce: () => "0123456789abcdef0123456789abcdef",
};

describe("WebCryptoRequestSigner", () => {
  it("matches the Node signer for the v2 profile", async () => {
    const request = {
      method: "POST",
      body: JSON.stringify({ hello: "world" }),
      headers: { "content-type": "application/json" },
    };
    const expected = new RequestSigner(base).sign(
      "https://api.example.com/v1/chat?stream=true",
      request,
    );
    const actual = await new WebCryptoRequestSigner(base).sign(
      "https://api.example.com/v1/chat?stream=true",
      request,
    );
    expect(actual).toEqual(expected);
  });

  it("matches the Node signer for the v1 profile", async () => {
    const config = { ...base, profile: "v1" as const };
    const request = {
      method: "GET",
      headers: { "content-type": "application/json" },
    };
    const expected = new RequestSigner(config).sign(
      "https://api.example.com/v1/models",
      request,
    );
    const actual = await new WebCryptoRequestSigner(config).sign(
      "https://api.example.com/v1/models",
      request,
    );
    expect(actual).toEqual(expected);
  });

  it("binds byte bodies identically", async () => {
    const body = new Uint8Array([1, 2, 3, 4, 5]);
    const request = { method: "PUT", body, headers: { "content-type": "application/octet-stream" } };
    const expected = new RequestSigner(base).sign("https://api.example.com/upload", request);
    const actual = await new WebCryptoRequestSigner(base).sign("https://api.example.com/upload", request);
    expect(actual).toEqual(expected);
  });
});
