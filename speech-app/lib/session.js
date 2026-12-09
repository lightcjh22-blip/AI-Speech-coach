/**
 * MVP httpOnly cookie session → server-owned userId.
 * Client-supplied userId is never trusted for ownership.
 */

import { randomUUID } from "node:crypto";

export const SESSION_COOKIE = "speech_sid";
const DEFAULT_MAX_AGE_SEC = 60 * 60 * 24 * 14; // 14 days

/** @type {Map<string, { userId: string, createdAt: number }>} */
const sessions = new Map();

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
  return sessions.get(sid) || null;
}

/**
 * Resolve authenticated principal userId from session cookie.
 * @returns {string|null}
 */
export function getSessionUserId(req) {
  return getSession(req)?.userId || null;
}

export function createSession(userId) {
  const sid = randomUUID();
  sessions.set(sid, { userId: String(userId), createdAt: Date.now() });
  return sid;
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
  const sid = getSessionId(req);
  if (sid) sessions.delete(sid);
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

/** Test helper — clear in-memory sessions */
export function _resetSessionsForTests() {
  sessions.clear();
}
