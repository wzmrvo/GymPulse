export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
}

export interface RateLimiter {
  consume(bucket: string, key: string, limit: number, windowMs: number): RateLimitResult;
}

interface WindowEntry {
  count: number;
  resetAtMs: number;
}

/**
 * Simple in-memory sliding-window limiter for S0/dev and unit tests.
 * Replace with Cloudflare KV/Rate Limiting Binding or Redis at S2+.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly store = new Map<string, WindowEntry>();

  consume(bucket: string, key: string, limit: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const fullKey = `${bucket}:${key}`;
    const existing = this.store.get(fullKey);

    if (!existing || existing.resetAtMs <= now) {
      const next: WindowEntry = { count: 1, resetAtMs: now + windowMs };
      this.store.set(fullKey, next);
      return { allowed: true, remaining: Math.max(0, limit - 1), resetAtMs: next.resetAtMs };
    }

    existing.count += 1;
    const allowed = existing.count <= limit;
    return {
      allowed,
      remaining: Math.max(0, limit - existing.count),
      resetAtMs: existing.resetAtMs,
    };
  }
}
