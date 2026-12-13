import { createHash, randomUUID } from 'node:crypto';
/**
 * Per user·situation·mode·jobTitle script queues (2–3 candidates).
 * Refill when ≤1 left; coalesce concurrent refills; late results only hit original queue.
 * Exact jobTitle keeps custom hope-jobs from mixing with each other or 「기타」.
 * First fill uses generateScripts (AI Hub / GPT / fallback) — not silent seed-only fallbacks.
 */

import { scriptsFor, validateScriptCandidate } from "./scripts.js";
import { taskKey } from './personalizedPractice.js';
import { generateScripts } from "./scriptGen.js";
import { jobQueueKey } from "./occupations.js";
import { attachPracticeGoal, goalFitsScript, phraseBoundary } from "./practiceGoals.js";

/** @type {Map<string, { items: object[], refill: Promise<void>|null }>} */
const queues = new Map();
const issued = new Map();

export function clearUserQueues(userId) {
  issued.delete(userId);
  for(const key of queues.keys())if(key.startsWith(`${userId}::`))queues.delete(key);
}

function keyOf(userId, situation, mode, jobTitle = "", context = "") {
  return `${userId}::${situation}::${mode}::${jobQueueKey(jobTitle)}::${context}`;
}

function ensureQueue(userId, situation, mode, jobTitle = "", context = "") {
  const key = keyOf(userId, situation, mode, jobTitle, context);
  if (!queues.has(key)) {
    queues.set(key, { items: [], refill: null });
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

function contextQueue(userId, situation, mode, ctx) {
  const key = createHash("sha256").update(JSON.stringify([ctx.goal,ctx.focus,ctx.preferGoal,ctx.pauseKind,ctx.experience,ctx.jobDuties])).digest("hex").slice(0,16);
  return ensureQueue(userId,situation,mode,ctx.jobTitle,key).q;
}

// Newest first. Include unrecorded skips, even across changes in coaching focus.
function history(userId, ctx) {
  const unique = new Map();
  for (const item of [...(issued.get(userId)||[]), ...ctx.recentScripts]) {
    const key = item.answer || item.question;
    if (key && !unique.has(key)) unique.set(key,item);
    if (unique.size===6) break;
  }
  return [...unique.values()];
}

function eligible(item, situation, mode, ctx, seen) {
  if (ctx.completed?.has(taskKey({practiceMode:mode,question:item.question,scriptText:item.answer}))) return false;
  return validateScriptCandidate(item,{
    situation,mode,recentAnswers:seen.map(s=>s.answer),recentQuestions:seen.map(s=>s.question).filter(Boolean),
  }).ok && (!ctx.preferGoal || goalFitsScript(ctx.preferGoal,item))
    && (!ctx.pauseKind || phraseBoundary(item.answer)?.kind===ctx.pauseKind);
}

function fillLocal(q, situation, mode, ctx, recent) {
  if (q.items.length>=2) return;
  const pool = scriptsFor(situation,mode);
  // A limited offline pool may exhaust a specific exercise. Release oldest exclusions first.
  for (let n=recent.length; n>=Math.min(1,recent.length) && q.items.length<2; n--) {
    for (const item of pool) {
      if (q.items.length>=2) break;
      if (eligible(item,situation,mode,ctx,[...recent.slice(0,n),...q.items])) q.items.push(stampFallback(item,ctx));
    }
  }
}

function refill(userId,situation,mode,ctx,q) {
  if (q.refill) return q.refill;
  q.refill = (async()=>{
    let candidates=[];
    try {
      candidates=await generateScripts({...ctx,situation,mode,recent:[...q.items,...history(userId,ctx)]});
    } catch (error) {
      console.warn('[scriptQueue] generation failed',error.name);
    }
    const recent=history(userId,ctx);
    for (const item of candidates) {
      if (q.items.length>=3) break;
      if (eligible(item,situation,mode,ctx,[...recent,...q.items])) q.items.push(item);
    }
    fillLocal(q,situation,mode,ctx,recent);
  })().finally(()=>{q.refill=null;});
  return q.refill;
}

export async function nextSpoken(userId,situation,mode,ctx={}) {
  const jobs=jobCtx(ctx);
  const q=contextQueue(userId,situation,mode,jobs);
  const fresh=item=>eligible(item,situation,mode,jobs,history(userId,jobs));
  q.items=q.items.filter(fresh);
  if (!q.items.length) await refill(userId,situation,mode,jobs,q);
  // Another request can issue a candidate while generation is in flight.
  const recent=history(userId,jobs);
  q.items=q.items.filter(fresh);
  if (!q.items.length) fillLocal(q,situation,mode,jobs,recent);
  const item=q.items.shift();
  if (!item) throw new Error('no compatible script');
  const result=issueScript({...item,id:randomUUID()},jobs);
  issued.set(userId,[{question:item.question,answer:item.answer,aihubCaseId:item.aihubCaseId},...recent].slice(0,6));
  if (q.items.length<=1) void refill(userId,situation,mode,jobs,q).catch(err=>console.warn('[scriptQueue]',err.name));
  return result;
}

export async function peekQueue(userId,situation,mode,jobTitle="",ctx={}) {
  const jobs=jobCtx({...ctx,jobTitle:jobTitle||ctx.jobTitle||ctx.job});
  const q=contextQueue(userId,situation,mode,jobs);
  const recent=history(userId,jobs);
  const preview={items:q.items.filter(i=>eligible(i,situation,mode,jobs,recent))};
  if (!preview.items.length) fillLocal(preview,situation,mode,jobs,recent);
  return preview.items.map(i=>issueScript(i,jobs));
}

export function _resetQueues() {
  queues.clear();
  issued.clear();
}
