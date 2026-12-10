import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwsSigV4, hmacSha256, sha256Hex } from "../../src/adapters/bedrock.js";

const credentials = {
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  region: "us-east-1",
};

describe("Bedrock SigV4 (WebCrypto)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sha256 matches node:crypto", async () => {
    const input = "hello bedrock";
    expect(await sha256Hex(input)).toBe(
      createHash("sha256").update(input).digest("hex"),
    );
  });

  it("hmac-sha256 matches node:crypto", async () => {
    const key = "secret-key";
    const data = "canonical-request";
    const actual = Buffer.from(await hmacSha256(key, data)).toString("hex");
    expect(actual).toBe(createHmac("sha256", key).update(data).digest("hex"));
  });

  it("produces a well-formed authorization header", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2015-08-30T12:36:00Z"));

    const signer = new AwsSigV4(credentials);
    const headers = await signer.sign(
      "POST",
      "https://bedrock-runtime.us-east-1.amazonaws.com/model/anthropic.claude/invoke",
      JSON.stringify({ prompt: "hi" }),
      { "content-type": "application/json" },
    );

    expect(headers["X-Amz-Date"]).toBe("20150830T123600Z");
    expect(headers["X-Amz-Content-Sha256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20150830\/us-east-1\/bedrock\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/,
    );
  });
});
