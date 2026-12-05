export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

export class FixedWindowLimiter {
  private readonly buckets = new Map<string, { windowStart: number; count: number }>();

  constructor(
    private readonly limit = 60,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  check(key: string): RateLimitResult {
    const now = this.now();
    const windowStart = Math.floor(now / this.windowMs) * this.windowMs;
    const bucket = this.buckets.get(key);

    if (!bucket || bucket.windowStart !== windowStart) {
      this.buckets.set(key, { windowStart, count: 1 });
      return { allowed: true, limit: this.limit, remaining: this.limit - 1, resetAt: windowStart + this.windowMs };
    }

    bucket.count += 1;
    return {
      allowed: bucket.count <= this.limit,
      limit: this.limit,
      remaining: Math.max(0, this.limit - bucket.count),
      resetAt: windowStart + this.windowMs,
    };
  }
}

let shared: FixedWindowLimiter | undefined;

export function apiRateLimiter(): FixedWindowLimiter {
  shared ??= new FixedWindowLimiter(
    Number(process.env.HILBRAS_RATE_LIMIT_PER_MINUTE ?? 60),
  );
  return shared;
}
