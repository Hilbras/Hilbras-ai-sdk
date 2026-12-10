import { describe, expect, it } from "vitest";
import { crossOriginRejection } from "../src/http";

const url = "https://console.hilbras.dev/api/keys";

describe("crossOriginRejection", () => {
  it("allows a request with no Origin header", () => {
    expect(crossOriginRejection(new Request(url, { method: "POST" }))).toBeNull();
  });

  it("allows the request's own origin", () => {
    const request = new Request(url, {
      method: "POST",
      headers: { origin: "https://console.hilbras.dev" },
    });
    expect(crossOriginRejection(request)).toBeNull();
  });

  it("rejects a different origin", () => {
    const request = new Request(url, {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    expect(crossOriginRejection(request)?.status).toBe(403);
  });

  it("rejects a malformed Origin", () => {
    const request = new Request(url, {
      method: "POST",
      headers: { origin: "not a url" },
    });
    expect(crossOriginRejection(request)?.status).toBe(403);
  });
});
