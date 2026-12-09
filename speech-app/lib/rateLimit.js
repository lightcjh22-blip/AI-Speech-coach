/**
 * Simple in-memory sliding-window rate limiter (per key).
 */

/**
 * @param {{ windowMs: number, max: number, keyFn?: (req: import("express").Request) => string, message?: string }} opts
 */
export function rateLimit(opts) {
  const windowMs = opts.windowMs;
  const max = opts.max;
  const keyFn =
    opts.keyFn ||
    ((req) =>
      req.sessionUserId ||
      req.ip ||
      req.socket?.remoteAddress ||
      "unknown");
  const message = opts.message || "rate limit exceeded";
  /** @type {Map<string, number[]>} */
  const hits = new Map();

  return function rateLimitMiddleware(req, res, next) {
    const key = String(keyFn(req) || "unknown");
    const now = Date.now();
    let bucket = hits.get(key) || [];
    bucket = bucket.filter((t) => now - t < windowMs);
    if (bucket.length >= max) {
      hits.set(key, bucket);
      res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: message });
    }
    bucket.push(now);
    hits.set(key, bucket);
    next();
  };
}

/** Test helper */
export function _resetRateLimitState(middleware) {
  // no-op placeholder; each middleware closes over its own Map
  void middleware;
}
