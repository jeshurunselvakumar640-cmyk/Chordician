/**
 * Shared in-memory sliding-window IP rate limiter for Express routes.
 * Includes bounded map eviction to prevent unbounded memory growth.
 */
export function createRateLimiter({ windowMs = 60_000, maxRequests = 45, maxBuckets = 5000 } = {}) {
  const buckets = new Map();

  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (now > entry.resetTime) {
        buckets.delete(key);
      }
    }
  }, Math.max(windowMs, 60_000));

  if (typeof pruneInterval.unref === 'function') {
    pruneInterval.unref();
  }

  return function checkRateLimit(identifier = 'unknown') {
    const now = Date.now();
    const key = String(identifier || 'unknown').slice(0, 128);
    let entry = buckets.get(key);

    if (!entry || now > entry.resetTime) {
      if (!entry && buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      entry = { count: 1, resetTime: now + windowMs };
      buckets.set(key, entry);
      return true;
    }

    entry.count += 1;
    return entry.count <= maxRequests;
  };
}

export function getClientIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req?.ip || req?.connection?.remoteAddress || 'unknown';
}
