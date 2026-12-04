/**
 * Fixed-window sliding rate limiter per key (e.g., user/IP).
 */
export class RateLimiter {
  constructor({ maxRequests = 120, windowMs = 60_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  check(key, now = Date.now()) {
    if (!this.maxRequests || this.maxRequests <= 0) {
      return { allowed: true, remaining: Infinity, retryAfterSec: 0 };
    }
    const cutoff = now - this.windowMs;
    let timestamps = this.buckets.get(key) ?? [];
    timestamps = timestamps.filter(ts => ts > cutoff);
    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    timestamps.push(now);
    this.buckets.set(key, timestamps);
    if (this.buckets.size > 5000) {
      for (const [k, list] of this.buckets) {
        if (list.every(ts => ts <= cutoff)) this.buckets.delete(k);
      }
    }
    return { allowed: true, remaining: this.maxRequests - timestamps.length, retryAfterSec: 0 };
  }
}
