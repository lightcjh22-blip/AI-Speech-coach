/**
 * Per user·situation·mode script queues (2–3 candidates).
 * Refill when ≤1 left; coalesce concurrent refills; late results only hit original queue.
 */

import { scriptsFor, validateScriptCandidate, pickScript } from "./scripts.js";
import { generateScripts } from "./scriptGen.js";

/** @type {Map<string, { items: object[], refill: Promise<void>|null, generation: number }>} */
const queues = new Map();

function keyOf(userId, situation, mode) {
  return `${userId}::${situation}::${mode}`;
}

function ensureQueue(userId, situation, mode) {
  const key = keyOf(userId, situation, mode);
  if (!queues.has(key)) {
    const seed = scriptsFor(situation, mode).slice(0, 3);
    queues.set(key, { items: seed, refill: null, generation: 0 });
  }
  return { key, q: queues.get(key) };
}

/**
 * Peek / take next script. Always returns a reviewed fallback if empty.
 */
export async function nextSpoken(userId, situation, mode, ctx = {}) {
  const { key, q } = ensureQueue(userId, situation, mode);
  if (q.items.length === 0) {
    q.items.push(pickScript(situation, mode, 0));
  }
  const item = q.items.shift();
  if (q.items.length <= 1) {
    scheduleRefill(userId, situation, mode, key, q, ctx);
  }
  return { ...item };
}

/**
 * Preload 2–3 without consuming.
 */
export function peekQueue(userId, situation, mode) {
  const { q } = ensureQueue(userId, situation, mode);
  return q.items.map((i) => ({ ...i }));
}

function scheduleRefill(userId, situation, mode, key, q, ctx) {
  if (q.refill) return q.refill;
  const generation = ++q.generation;
  q.refill = (async () => {
    try {
      const generated = await generateScripts({
        situation,
        mode,
        job: ctx.job,
        goal: ctx.goal,
        experience: ctx.experience,
        focus: ctx.focus,
        recent: q.items.concat(ctx.recentScripts || []).slice(-6),
      });
      // Late arrival after mode switch: only apply if still same generation & key
      const current = queues.get(key);
      if (!current || current.generation !== generation) return;

      for (const cand of generated) {
        const v = validateScriptCandidate(cand, {
          situation,
          mode,
          recentAnswers: current.items.map((i) => i.answer).filter(Boolean),
        });
        if (!v.ok) continue;
        if (current.items.length >= 3) break;
        current.items.push(cand);
      }
      // Ensure at least 2
      while (current.items.length < 2) {
        const fb = pickScript(situation, mode, current.items.length);
        current.items.push({ ...fb });
      }
    } catch (err) {
      console.warn("[scriptQueue] refill failed", err.message || err);
      const current = queues.get(key);
      if (current && current.items.length < 2) {
        current.items.push(pickScript(situation, mode, current.items.length));
      }
    } finally {
      const current = queues.get(key);
      if (current) current.refill = null;
    }
  })();
  return q.refill;
}

/** Test helper */
export function _resetQueues() {
  queues.clear();
}
