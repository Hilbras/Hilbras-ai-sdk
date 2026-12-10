import { sql } from "drizzle-orm";
import { db } from "../db";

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

/** Parse the per-minute limit; an empty, zero, negative, or non-finite value
 * falls back to the documented default instead of disabling or breaking the
 * limiter. */
export function parseRateLimit(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : 60;
}

export function apiRateLimiter(): FixedWindowLimiter {
  shared ??= new FixedWindowLimiter(
    parseRateLimit(process.env.HILBRAS_RATE_LIMIT_PER_MINUTE),
  );
  return shared;
}

/**
 * Shared per-key fixed-window limit backed by Postgres.
 *
 * The in-process limiter is per serverless instance, so the documented 60/min
 * cap multiplied by the instance count. This counter lives in one row per key
 * and is updated atomically. If the database is unavailable the call degrades
 * to the in-process window rather than failing open (audit lead N-2).
 */
export async function checkRateLimit(
  key: string,
  limit = parseRateLimit(process.env.HILBRAS_RATE_LIMIT_PER_MINUTE),
  windowMs = 60_000,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  try {
    const result = await db.execute(sql`
      INSERT INTO rate_limits (key, window_start, count, updated_at)
      VALUES (${key}, ${windowStart}, 1, now())
      ON CONFLICT (key) DO UPDATE SET
        count = CASE
          WHEN rate_limits.window_start = ${windowStart} THEN rate_limits.count + 1
          ELSE 1
        END,
        window_start = CASE
          WHEN rate_limits.window_start = ${windowStart} THEN rate_limits.window_start
          ELSE ${windowStart}
        END,
        updated_at = now()
      RETURNING count, window_start
    `);
    const row = (result as unknown as { rows?: Array<{ count: number; window_start: Date | string }> })
      .rows?.[0];
    if (!row) throw new Error("rate limit upsert returned no row");
    const count = Number(row.count);
    const start = new Date(row.window_start).getTime();
    if (count === 1) {
      // Opportunistic cleanup of windows from previous periods.
      void db
        .execute(sql`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`)
        .catch(() => {});
    }
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetAt: start + windowMs,
    };
  } catch {
    return apiRateLimiter().check(key);
  }
}
