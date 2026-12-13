import { createHash } from 'node:crypto';
/**
 * Per user·situation·mode·jobTitle script queues (2–3 candidates).
 * Refill when ≤1 left; coalesce concurrent refills; late results only hit original queue.
 * Exact jobTitle keeps custom hope-jobs from mixing with each other or 「기타」.
 * First fill uses generateScripts (AI Hub / GPT / fallback) — not silent seed-only fallbacks.
 */

import { scriptsFor, validateScriptCandidate, pickScript } from "./scripts.js";
import { generateScripts } from "./scriptGen.js";
import { jobQueueKey } from "./occupations.js";
import { attachPracticeGoal, questionsLookAlike } from "./practiceGoals.js";

/** @type {Map<string, { items: object[], refill: Promise<void>|null, generation: number, priming: Promise<void>|null }>} */
const queues = new Map();

function keyOf(userId, situation, mode, jobTitle = "", context = "") {
  return `${userId}::${situation}::${mode}::${jobQueueKey(jobTitle)}::${context}`;
}

function ensureQueue(userId, situation, mode, jobTitle = "", context = "") {
  const key = keyOf(userId, situation, mode, jobTitle, context);
  if (!queues.has(key)) {
    queues.set(key, { items: [], refill: null, generation: 0, priming: null });
  }
  return { key, q: queues.get(key) };
}

function jobCtx(ctx = {}) {
  const jobTitle = ctx.jobTitle || ctx.job || "";
  return {
    ...ctx,
    job: jobTitle,
    jobTitle,
    jobId: ctx.jobId,
    jobSource: ctx.jobSource,
    jobDuties: ctx.jobDuties,
    occupationHint: ctx.occupationHint,
    lastGoalId: ctx.lastGoalId || null,
    recentScripts: ctx.recentScripts || [],
  };
}

function stampFallback(fb, ctx) {
  return attachPracticeGoal(
    {
      ...fb,
      jobTitle: ctx.jobTitle || ctx.job,
      job: ctx.jobTitle || ctx.job,
      jobId: ctx.jobId,
      jobSource: ctx.jobSource,
      jobDuties: ctx.jobDuties,
      commonPractice: true,
      practiceLabel: "공통 연습",
    },
    { lastGoalId: ctx.lastGoalId }
  );
}

function issueScript(item, ctx) {
  return attachPracticeGoal(
    {
      ...item,
      jobTitle: item.jobTitle || ctx.jobTitle,
      job: item.jobTitle || item.job || ctx.jobTitle,
      jobId: item.jobId || ctx.jobId || null,
      jobSource: item.jobSource || ctx.jobSource || null,
      jobDuties: item.jobDuties || ctx.jobDuties || null,
    },
    { lastGoalId: ctx.lastGoalId }
  );
}

async function primeQueue(userId, situation, mode, key, q, ctx) {
  if (q.items.length > 0) return;
  if (q.priming) return q.priming;
  q.priming = (async () => {
    try {
      const generated = await generateScripts({
        situation,
        mode,
        job: ctx.jobTitle || ctx.job,
        jobTitle: ctx.jobTitle || ctx.job,
        jobId: ctx.jobId,
        jobSource: ctx.jobSource,
        jobDuties: ctx.jobDuties,
        occupationHint: ctx.occupationHint,
        goal: ctx.goal,
        experience: ctx.experience,
        focus: ctx.focus,
        recent: ctx.recentScripts || [],
        lastGoalId: ctx.lastGoalId,
      });
      const current = queues.get(key);
      if (!current) return;
      for (const cand of generated) {
        const v = validateScriptCandidate(cand, {
          situation,
          mode,
          recentAnswers: current.items.map((i) => i.answer).filter(Boolean),
          recentQuestions: [
            ...current.items.map((i) => i.question),
            ...(ctx.recentScripts || []).map((i) => i.question),
          ].filter(Boolean),
        });
        if (!v.ok) continue;
        if ((ctx.recentScripts || []).some((r) => questionsLookAlike(r.question, cand.question))) continue;
        if (current.items.length >= 3) break;
        current.items.push(cand);
      }
      while (current.items.length < 2) {
        current.items.push(stampFallback(pickScript(situation, mode, current.items.length), ctx));
      }
    } catch (err) {
      console.warn("[scriptQueue] prime failed", err.message || err);
      const current = queues.get(key);
      if (current && current.items.length === 0) {
        for (const s of scriptsFor(situation, mode).slice(0, 3)) {
          current.items.push(stampFallback(s, ctx));
        }
      }
    } finally {
      const current = queues.get(key);
      if (current) current.priming = null;
    }
  })();
  return q.priming;
}

/**
 * Peek / take next script. Always returns a reviewed fallback if empty.
 */
export async function nextSpoken(userId, situation, mode, ctx = {}) {
  const jobs = jobCtx(ctx);
  const { key, q } = ensureQueue(userId, situation, mode, jobs.jobTitle, createHash("sha256").update(JSON.stringify([jobs.goal||"",jobs.focus||""])).digest("hex").slice(0,16));
  await primeQueue(userId, situation, mode, key, q, jobs);
  if (q.items.length === 0) {
    q.items.push(stampFallback(pickScript(situation, mode, 0), jobs));
  }
  const item = q.items.shift();
  if (q.items.length <= 1) {
    scheduleRefill(userId, situation, mode, key, q, jobs);
  }
  return issueScript(item, jobs);
}

/**
 * Preload 2–3 without consuming.
 */
export async function peekQueue(userId, situation, mode, jobTitle = "", ctx = {}) {
  const jobs = jobCtx({ ...ctx, jobTitle: jobTitle || ctx.jobTitle || ctx.job });
  const { key, q } = ensureQueue(userId, situation, mode, jobs.jobTitle, createHash("sha256").update(JSON.stringify([jobs.goal||"",jobs.focus||""])).digest("hex").slice(0,16));
  await primeQueue(userId, situation, mode, key, q, jobs);
  return q.items.map((i) => issueScript(i, jobs));
}

function scheduleRefill(userId, situation, mode, key, q, ctx) {
  if (q.refill) return q.refill;
  const generation = ++q.generation;
  q.refill = (async () => {
    try {
      const generated = await generateScripts({
        situation,
        mode,
        job: ctx.jobTitle || ctx.job,
        jobTitle: ctx.jobTitle || ctx.job,
        jobId: ctx.jobId,
        jobSource: ctx.jobSource,
        jobDuties: ctx.jobDuties,
        occupationHint: ctx.occupationHint,
        goal: ctx.goal,
        experience: ctx.experience,
        focus: ctx.focus,
        recent: q.items.concat(ctx.recentScripts || []).slice(-6),
        lastGoalId: ctx.lastGoalId,
      });
      const current = queues.get(key);
      if (!current || current.generation !== generation) return;

      for (const cand of generated) {
        const v = validateScriptCandidate(cand, {
          situation,
          mode,
          recentAnswers: current.items.map((i) => i.answer).filter(Boolean),
          recentQuestions: [
            ...current.items.map((i) => i.question),
            ...(ctx.recentScripts || []).map((i) => i.question),
          ].filter(Boolean),
        });
        if (!v.ok) continue;
        if ((ctx.recentScripts || []).some((r) => questionsLookAlike(r.question, cand.question))) continue;
        if (current.items.length >= 3) break;
        current.items.push(cand);
      }
      while (current.items.length < 2) {
        current.items.push(stampFallback(pickScript(situation, mode, current.items.length), ctx));
      }
    } catch (err) {
      console.warn("[scriptQueue] refill failed", err.message || err);
      const current = queues.get(key);
      if (current && current.items.length < 2) {
        current.items.push(stampFallback(pickScript(situation, mode, current.items.length), ctx));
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
