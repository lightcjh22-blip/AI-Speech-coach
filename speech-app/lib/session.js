/**
 * httpOnly signed cookie session → server-owned userId.
 * Stateless seal so serverless / multi-instance hosts keep ownership.
 * Client-supplied userId is never trusted for ownership.
 *
 * SESSION_SECRET must come from env / Cursor secret bind only — no shipped fallback.
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "speech_sid";
const DEFAULT_MAX_AGE_SEC = 60 * 60 * 24 * 14; // 14 days
/** Minimum entropy for SESSION_SECRET (chars). */
export const MIN_SESSION_SECRET_LEN = 32;

function isProdLike() {
  return (
    process.env.NODE_ENV === "production" ||
    Boolean(process.env.VERCEL) ||
    Boolean(process.env.CURSOR_APP_ID)
  );
}

/**
 * Resolve SESSION_SECRET from env only. No hardcoded / CURSOR_APP_ID fallback.
 * @returns {string}
 */
export function getSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (typeof secret !== "string" || !secret.trim()) {
    const err = new Error(
      "SESSION_SECRET is required (bind via Cursor secrets or set in env; no shipped fallback)"
    );
    err.code = "SESSION_SECRET_MISSING";
    throw err;
  }
  if (secret.length < MIN_SESSION_SECRET_LEN) {
    const err = new Error(
      `SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LEN} characters`
    );
    err.code = "SESSION_SECRET_WEAK";
    throw err;
  }
  return secret;
}

/**
 * Fail closed when secret is missing/weak.
 * Always throws on missing/weak secret (no shipped fallback).
 * In production-like hosts this must run at boot before serving.
 */
export function assertSessionSecretConfigured() {
  getSessionSecret();
}

function sessionSecret() {
  return getSessionSecret();
}

function seal(payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", sessionSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function unseal(token) {
  if (!token || typeof token !== "string") return null;
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return null;
  const body = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  if (!body || !sig) return null;
  let expected;
  try {
    expected = createHmac("sha256", sessionSecret()).update(body).digest("base64url");
  } catch {
    return null;
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!data || typeof data.userId !== "string" || !data.userId) return null;
    const maxAgeMs = (Number(process.env.SESSION_MAX_AGE_SEC) || DEFAULT_MAX_AGE_SEC) * 1000;
    if (data.createdAt && Date.now() - Number(data.createdAt) > maxAgeMs) return null;
    return data;
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = Object.create(null);
  if (!header) return out;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function getSessionId(req) {
  const cookies = parseCookies(req.headers?.cookie);
  return cookies[SESSION_COOKIE] || null;
}

export function getSession(req) {
  const sid = getSessionId(req);
  if (!sid) return null;
  const data = unseal(sid);
  if (!data?.userId) return null;
  return { userId: data.userId, createdAt: data.createdAt || 0 };
}

/**
 * Resolve authenticated principal userId from session cookie.
 * @returns {string|null}
 */
export function getSessionUserId(req) {
  return getSession(req)?.userId || null;
}

export function createSession(userId) {
  return seal({ userId: String(userId), createdAt: Date.now() });
}

/**
 * Bind or reuse a session for this response.
 * Existing valid session wins; never trust client-claimed userId.
 */
export function ensureSession(req, res) {
  const existing = getSession(req);
  if (existing?.userId) {
    touchSessionCookie(req, res, getSessionId(req));
    return existing.userId;
  }

  const userId = `u_${randomUUID().slice(0, 12)}`;
  const sid = createSession(userId);
  setSessionCookie(req, res, sid);
  return userId;
}

export function clearSession(req, res) {
  const secure = cookieSecure(req);
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${
      secure ? "; Secure" : ""
    }`
  );
}

function cookieSecure(req) {
  if (process.env.COOKIE_SECURE === "1") return true;
  if (process.env.COOKIE_SECURE === "0") return false;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  return proto === "https" || Boolean(req.secure);
}

function setSessionCookie(req, res, sid) {
  const maxAge = Number(process.env.SESSION_MAX_AGE_SEC) || DEFAULT_MAX_AGE_SEC;
  const secure = cookieSecure(req);
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${
      secure ? "; Secure" : ""
    }`
  );
}

function touchSessionCookie(req, res, sid) {
  if (!sid) return;
  setSessionCookie(req, res, sid);
}

/**
 * Express middleware: require session; attach req.sessionUserId.
 * Optionally enforce that :userId / body.userId / query.userId matches session.
 */
export function requireSession({ matchParam } = {}) {
  return (req, res, next) => {
    const userId = getSessionUserId(req);
    if (!userId) {
      return res.status(401).json({ error: "auth required" });
    }
    req.sessionUserId = userId;

    if (matchParam) {
      const claimed = String(req.params?.[matchParam] || "").trim();
      if (claimed && claimed !== userId) {
        return res.status(403).json({ error: "forbidden" });
      }
    }

    const bodyId = req.body?.userId != null ? String(req.body.userId).trim() : "";
    if (bodyId && bodyId !== userId) {
      return res.status(403).json({ error: "forbidden" });
    }

    const queryId = req.query?.userId != null ? String(req.query.userId).trim() : "";
    if (queryId && queryId !== userId) {
      return res.status(403).json({ error: "forbidden" });
    }

    next();
  };
}

/** Sanitize userId for media filenames (ownership encoded in name). */
export function safeUserIdForFilename(userId) {
  return String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

/**
 * Build owned media filename: `{prefix}_{userId}_{id}.{ext}`
 */
export function ownedMediaFilename(prefix, userId, id, ext) {
  const u = safeUserIdForFilename(userId);
  const safeId = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
  const safeExt = String(ext || "bin").replace(/[^a-zA-Z0-9]/g, "");
  return `${prefix}_${u}_${safeId}.${safeExt}`;
}

/**
 * True when basename encodes the session userId as owner.
 */
export function isOwnedMediaFilename(name, prefix, userId, ext) {
  const u = safeUserIdForFilename(userId);
  if (!u) return false;
  const safeExt = String(ext || "bin").replace(/[^a-zA-Z0-9]/g, "");
  const re = new RegExp(
    `^${prefix}_${u}_[a-zA-Z0-9_-]+\\.${safeExt}$`
  );
  return re.test(pathBasename(name));
}

function pathBasename(name) {
  const s = String(name || "");
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return i >= 0 ? s.slice(i + 1) : s;
}

/** Test helper — signed cookies need no server map; kept for API compat */
export function _resetSessionsForTests() {
  /* no-op: sessions are sealed in the cookie */
}

/**
 * Call from process boot (Express listen / Next route).
 * Production-like hosts fail closed; local/dev also require env (no shipped fallback)
 * but the caller decides when to assert (tests set SESSION_SECRET first).
 */
export function assertSessionSecretAtBoot() {
  try {
    assertSessionSecretConfigured();
  } catch (err) {
    if (isProdLike()) {
      console.error("[session] refusing to start:", err.message);
      throw err;
    }
    throw err;
  }
}