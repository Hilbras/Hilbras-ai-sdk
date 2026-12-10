import { describe, expect, it } from "vitest";
import { FixedWindowLimiter, parseRateLimit } from "../src/rate-limit/limiter";

describe("fixed-window rate limiter", () => {
  it("allows the limit then blocks within a window", () => {
    const clock = { t: 0 };
    const limiter = new FixedWindowLimiter(2, 1_000, () => clock.t);

    expect(limiter.check("key").allowed).toBe(true);
    expect(limiter.check("key").allowed).toBe(true);
    const blocked = limiter.check("key");
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it("resets at the next window", () => {
    const clock = { t: 0 };
    const limiter = new FixedWindowLimiter(1, 1_000, () => clock.t);
    expect(limiter.check("key").allowed).toBe(true);
    expect(limiter.check("key").allowed).toBe(false);
    clock.t = 1_000;
    expect(limiter.check("key").allowed).toBe(true);
  });

  it("isolates keys", () => {
    const limiter = new FixedWindowLimiter(1, 1_000, () => 0);
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
  });

  it("reports remaining and reset time", () => {
    const limiter = new FixedWindowLimiter(5, 1_000, () => 250);
    const first = limiter.check("key");
    expect(first.remaining).toBe(4);
    expect(first.resetAt).toBe(1_000);
  });
});

describe("rate limit environment parsing", () => {
  it("falls back to 60 for invalid values instead of disabling the limit", () => {
    for (const value of [undefined, "", "0", "-5", "abc", "Infinity", "NaN", "1.5"]) {
      expect(parseRateLimit(value)).toBe(60);
    }
    expect(parseRateLimit("120")).toBe(120);
  });
});
