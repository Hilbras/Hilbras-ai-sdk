import { describe, expect, it } from "vitest";
import { safePathSegment } from "../src/utils/path-safety.js";

describe("safePathSegment", () => {
  it("accepts provider ids with the separators providers require", () => {
    expect(safePathSegment("anthropic.claude-3-5-sonnet-20241022-v2:0")).toBe(
      "anthropic.claude-3-5-sonnet-20241022-v2:0",
    );
    expect(safePathSegment("claude-3-5-sonnet@20240620")).toBe("claude-3-5-sonnet@20240620");
    expect(safePathSegment("accounts/fireworks/models/llama-v3")).toBe(
      "accounts/fireworks/models/llama-v3",
    );
  });

  it("rejects path-traversal and prefix escapes", () => {
    for (const value of [
      "../admin",
      "../../admin",
      "a/../../admin",
      "a/./admin",
      "/absolute",
      ".",
      "..",
      "..\\..\\admin",
      "..%2fadmin",
      "foo?x=1",
      "foo#frag",
      "",
    ]) {
      expect(() => safePathSegment(value), value).toThrow();
    }
  });
});
