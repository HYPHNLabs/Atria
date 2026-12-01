// Fixed-window rate limits held in memory. Keys are visitor IPs (or "global").
// Nothing here is written to disk; a restart forgets every counter.

export type Take = { ok: true; remaining: number } | { ok: false; retryAfterSec: number };

export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  readonly limit: number;
  readonly windowMs: number;
  private now: () => number;

  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Counts one use for `key`; refuses once the window's limit is reached. */
  take(key: string): Take {
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
    }
    if (w.count >= this.limit) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)) };
    w.count++;
    return { ok: true, remaining: this.limit - w.count };
  }

  /** Gives back one use, e.g. when the request failed for a reason that is not the visitor's. */
  refund(key: string): void {
    const w = this.windows.get(key);
    if (w && w.count > 0) w.count--;
  }

  /** Drops expired windows so the map does not grow without bound. */
  sweep(): void {
    const t = this.now();
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }

  get size(): number {
    return this.windows.size;
  }
}

/** Several limiters that must all allow a request; a refusal refunds the ones already taken. */
export function takeAll(pairs: [RateLimiter, string][]): Take {
  const taken: [RateLimiter, string][] = [];
  let remaining = Infinity;
  for (const [limiter, key] of pairs) {
    const r = limiter.take(key);
    if (!r.ok) {
      for (const [l, k] of taken) l.refund(k);
      return r;
    }
    taken.push([limiter, key]);
    remaining = Math.min(remaining, r.remaining);
  }
  return { ok: true, remaining };
}
