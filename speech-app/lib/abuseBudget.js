/**
 * Extra abuse caps beyond per-route sliding windows.
 * In-memory only (serverless instances are separate) — still raises the bar.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** @type {Map<string, { start: number, analyze: number, tts: number, scripts: number }>} */
const byIp = new Map();

function dayBucket(ip) {
  const key = ip || "anon";
  const now = Date.now();
  let b = byIp.get(key);
  if (!b || now - b.start >= DAY_MS) {
    b = { start: now, analyze: 0, tts: 0, scripts: 0, sessions: 0 };
    byIp.set(key, b);
  }
  return b;
}

export function dailyLimits() {
  return {
    analyze: Number(process.env.DAILY_ANALYZE_MAX) || 20,
    tts: Number(process.env.DAILY_TTS_MAX) || 30,
    scripts: Number(process.env.DAILY_SCRIPTS_MAX) || 40,
    sessions: Number(process.env.DAILY_SESSION_START_MAX) || 25,
  };
}

/**
 * @param {string} ip
 * @param {"analyze"|"tts"|"scripts"|"sessions"} kind
 * @returns {{ ok: boolean, reason?: string }}
 */
export function consumeDailyBudget(ip, kind) {
  const limits = dailyLimits();
  const b = dayBucket(ip);
  const max = limits[kind];
  if (!(max > 0)) return { ok: true };
  if (b[kind] >= max) {
    return { ok: false, reason: `daily ${kind} budget exceeded` };
  }
  b[kind] += 1;
  return { ok: true };
}

export function _resetAbuseBudgetForTests() {
  byIp.clear();
}
