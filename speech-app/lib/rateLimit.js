/**
 * Simple in-memory sliding-window rate limiter (per key).
 *
 * Limits are per Node process. On multi-instance / serverless hosts each
 * replica keeps its own counters — pair with SPEECH_ACCESS_CODE and
 * lib/abuseBudget.js daily caps, or terminate behind a shared edge limiter.
 * Set RATE_LIMIT_*_MAX env vars to tighten further.
 */

/**
 * @param {{
 *   windowMs: number,
 *   max: number | (() => number),
 *   keyFn?: (req: import("express").Request) => string,
 *   message?: string
 * }} opts
 */
export function rateLimit(opts) {
  const windowMs = opts.windowMs;
  const maxOpt = opts.max;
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

  function resolveMax() {
    const m = typeof maxOpt === "function" ? maxOpt() : maxOpt;
    const n = Number(m);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function rateLimitMiddleware(req, res, next) {
    const key = String(keyFn(req) || "unknown");
    const now = Date.now();
    const max = resolveMax();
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
  }

  rateLimitMiddleware.reset = () => hits.clear();
  return rateLimitMiddleware;
}

/** Test helper — clear sliding window for a limiter created by rateLimit() */
export function _resetRateLimitState(middleware) {
  if (middleware && typeof middleware.reset === "function") {
    middleware.reset();
  }
}
