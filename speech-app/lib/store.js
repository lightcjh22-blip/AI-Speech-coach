import { analyzeSemantics } from './impressionCoaching.js';
/**
 * JSON store: users, takes (isolated), axis unlock state, habit summary.
 */

import fs from "node:fs/promises";
import { storedAnalysisFailure } from "./analysisFailure.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { computeAxes, newlyUnlockedAxes, AXIS_IDS, isMockSttTake } from "./axes.js";
import { buildTakeFeedback } from "./takeFeedback.js";
import { buildSpeakingProfile } from "./speakingProfile.js";
import { resolveDataDir } from "./dataDir.js";

const DATA_DIR = resolveDataDir();
const STORE_PATH = path.join(DATA_DIR, "store.json");

/** @type {{ users: Record<string, object> } | null} */
let cache = null;
let writeChain = Promise.resolve();

async function ensureDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readStore() {
  if (cache) return cache;
  await ensureDir();
  try {
    const raw = await fs.readFile(STORE_PATH, "utf8");
    cache = JSON.parse(raw);
  } catch {
    cache = { users: {} };
  }
  if (!cache.users) cache.users = {};
  return cache;
}

function scheduleWrite() {
  writeChain = writeChain.catch(()=>{})
    .then(async () => {
      await ensureDir();
      const temp=STORE_PATH+".tmp";
      await fs.writeFile(temp, JSON.stringify(cache, null, 2), "utf8");
      await fs.rename(temp,STORE_PATH);
    })
    ;
  return writeChain;
}

/**
 * @param {string} userId
 * @param {object} profile
 */
export async function upsertUser(userId, profile) {
  const store = await readStore();
  const now = new Date().toISOString();
  const existing = store.users[userId];
  if (existing) {
    existing.profile = { ...existing.profile, ...profile };
    existing.updatedAt = now;
  } else {
    store.users[userId] = {
      id: userId,
      profile,
      createdAt: now,
      updatedAt: now,
      takes: [],
      turns: [], // legacy alias kept for older readers
      habitSummary: "",
      unlockedAxisIds: [],
      notifiedUnlocks: [],
      analysisVersion: 1,
      issuedScripts: [],
    };
  }
  await scheduleWrite();
  return store.users[userId];
}

export async function getUser(userId) {
  const store = await readStore();
  return store.users[userId] || null;
}

export async function getPriorContext(userId, limit = 5) {
  const user = await getUser(userId);
  if (!user) {
    return { habitSummary: "", recentTurns: [], takes: [], profile: null, axes: computeAxes([]) };
  }
  const takes = user.takes || [];
  const recentTurns = takes.slice(-limit).map((t) => ({
    script: t.scriptText || t.script,
    habits: t.habits || [],
    feedbackText: t.feedbackText,
    createdAt: t.createdAt,
    takeId: t.id,
    mode: t.practiceMode,
  }));
  return {
    habitSummary: user.habitSummary || "",
    recentTurns,
    takes,
    profile: user.profile,
    axes: computeAxes(takes),
    unlockedAxisIds: user.unlockedAxisIds || [],
  };
}

/**
 * Content hash for idempotent evidence counting.
 * @param {Buffer|string} data
 */
export function hashContent(data) {
  return createHash("sha256").update(data).digest("hex").slice(0, 24);
}

/**
 * Append a take (isolated recording unit). Dedupes identical contentHash for axis counting.
 * @param {string} userId
 * @param {object} take
 */
export async function appendTake(userId, take) {
  const store = await readStore();
  const user = store.users[userId];
  if (!user) throw new Error("user not found");
  if (!user.takes) user.takes = [];

  const record = {
    id: take.id || `take_${randomUUID().slice(0, 12)}`,
    createdAt: new Date().toISOString(),
    status: take.status || "complete",
    pipelineError: take.pipelineError || null,
    situation: take.situation,
    practiceMode: take.practiceMode,
    job: take.job,
    jobId: take.jobId || null,
    jobTitle: take.jobTitle || take.job || null,
    jobSource: take.jobSource || null,
    jobDuties: take.jobDuties || null,
    targetImpression: take.targetImpression ?? take.goal ?? "",
    listenerImpression: take.listenerImpression || null, listenerRequired:take.listenerRequired===true,
    impressionCoaching:take.impressionCoaching || null, impressionComparison:take.impressionComparison || null,
    semanticAnalysis:take.semanticAnalysis || null, impressionSummary:take.impressionSummary || null,
    goal: take.goal,
    scriptGoal: take.practiceMode === "free" ? "" : take.scriptGoal || take.goal || "",
    practiceGoal: take.practiceGoal || null,
    replayOfTakeId: take.replayOfTakeId || null,
    sentAt: take.sentAt || null,
    repliedAt: take.repliedAt || null,
    question: take.question || "",
    scriptText: take.scriptText || take.script || "",
    scriptId: take.scriptId || null,
    searchSource: take.searchSource || null,
    generationSource: take.generationSource || null,
    corpus: take.corpus || null,
    aihubCaseId: take.aihubCaseId || null,
    refAudioId: take.refAudioId || null,
    contentHash: take.contentHash || null,
    wavPath: take.wavPath || null,
    sampleRate: Number.isFinite(take.sampleRate) ? take.sampleRate : null,
    clippingRatio: Number.isFinite(take.clippingRatio) ? take.clippingRatio : null,
    durationSec: Number.isFinite(Number(take.durationSec)) ? Number(take.durationSec) : null,
    originalExt: take.originalExt || null,
    transcript: take.transcript || "",
    transcriptRaw: take.transcriptRaw || take.transcript || "",
    words: take.words || [],
    segments: take.segments || [],
    alignment: take.alignment || null,
    observations: take.observations || {},
    vowelObservations: take.vowelObservations || [],
    etri: take.etri || null,
    impressionCompare: take.impressionCompare || null,
    feedbackText: take.feedbackText || "",
    habits: take.habits || [],
    clips: take.clips || [],
    clipLabels: (take.clips || []).map((c) => c.label),
    stages: take.stages || {},
    mode: take.mode || "fallback",
    sttMode: take.sttMode,
    coachMode: take.coachMode,
    sttProvider: take.sttProvider,
    transcriptIsMock:
      take.transcriptIsMock === true ||
      take.sttProvider === "mock" ||
      (take.sttMode === "fallback" && take.sttProvider === "mock"),
    analysisVersion: take.analysisVersion || user.analysisVersion || 1,
  };

  user.takes.push(record);
  // Keep legacy turns mirror — exclude mock-STT takes from "real history" summaries
  user.turns = user.takes
    .filter((t) => !isMockSttTake(t))
    .map((t) => ({
      id: t.id,
      createdAt: t.createdAt,
      script: t.scriptText,
      transcript: t.transcript,
      feedbackText: t.feedbackText,
      habits: t.habits,
      clipLabels: t.clipLabels,
      mode: t.mode,
    }));
  user.updatedAt = record.createdAt;

  const recentHabits = user.takes
    .filter((t) => !isMockSttTake(t))
    .slice(-6)
    .flatMap((t) => t.habits || [])
    .filter(Boolean);
  const unique = [...new Set(recentHabits)].slice(0, 8);
  if (unique.length) user.habitSummary = `반복 관찰: ${unique.join("; ")}`;

  const axes = computeAxes(user.takes);
  const fresh = newlyUnlockedAxes(user.unlockedAxisIds || [], axes);
  user.unlockedAxisIds = AXIS_IDS.filter((id) => axes.axes[id].unlocked);
  const notify = fresh.filter((id) => !(user.notifiedUnlocks || []).includes(id));
  if (notify.length) {
    user.notifiedUnlocks = [...new Set([...(user.notifiedUnlocks || []), ...notify])];
  }

  await scheduleWrite();
  return {
    take: record,
    axes: { ...axes, newlyUnlocked: notify },
    habitSummary: user.habitSummary,
  };
}

/** Acknowledge unlock notifications (profile viewed). */
export async function ackUnlockNotifications(userId) {
  const store = await readStore();
  const user = store.users[userId];
  if (!user) return null;
  user.notifiedUnlocks = [...(user.unlockedAxisIds || [])];
  await scheduleWrite();
  return { ok: true };
}

export async function getTake(userId, takeId) {
  const user = await getUser(userId);
  if (!user) return null;
  return (user.takes || []).find((t) => t.id === takeId) || null;
}

export async function deleteOwnedTake(userId,takeId) {
  const store=await readStore(),user=store.users[userId];
  const take=user?.takes?.find(t=>t.id===takeId);
  if(!take)return null;
  user.takes=user.takes.filter(t=>t.id!==takeId);
  user.turns=(user.turns||[]).filter(t=>t.id!==takeId);
  for(const t of user.takes){t.impressionSummary=null;if(t.impressionComparison?.previousTakeId===takeId)t.impressionComparison=null;}
  user.issuedScripts=(user.issuedScripts||[]).filter(s=>s.replayOfTakeId!==takeId);
  user.unlockedAxisIds=AXIS_IDS.filter(id=>computeAxes(user.takes).axes[id].unlocked);
  await scheduleWrite();return take;
}

export async function rememberIssuedScript(userId, script) {
  if (!userId || !script?.id) return null;
  const store = await readStore();
  const user = store.users[userId];
  if (!user) return null;
  if (!Array.isArray(user.issuedScripts)) user.issuedScripts = [];
  if(!script.semanticAnalysis && script.mode!=="free") script.semanticAnalysis=await analyzeSemantics(script.answer,script.situation);
  const record = {
    semanticAnalysis:script.semanticAnalysis || null,
    id: script.id,
    issuedAt: user.issuedScripts.find(item => item.id === script.id)?.issuedAt || new Date().toISOString(),
    situation: script.situation,
    mode: script.mode,
    question: script.question || "",
    answer: script.answer || "",
    practiceGoal: script.practiceGoal || null,
    strengthTargets: script.strengthTargets || null,
    source: script.source || null, generationSource: script.generationSource || null,
    corpus: script.corpus || null, aihubCaseId: script.aihubCaseId || null,
    searchSource: script.searchSource || null, hypothetical: script.hypothetical || false,
    commonPractice: script.commonPractice || false,
    replayOfTakeId: script.replayOfTakeId || null,
    jobTitle: script.jobTitle || script.job || null,
  };
  user.issuedScripts = [record, ...user.issuedScripts.filter((item) => item.id !== script.id)];
  user.currentScriptId = script.id;
  await scheduleWrite();
  return record;
}

export async function getIssuedScript(userId, scriptId) {
  const user = await getUser(userId);
  if (!user || !scriptId) return null;
  return (user.issuedScripts || []).find((item) => item.id === scriptId) || null;
}

/**
 * In-place update of an existing take (reanalyze). Does NOT append a new take,
 * so practice counts / unlock evidence are not double-counted. contentHash kept.
 * @param {string} userId
 * @param {string} takeId
 * @param {object} patch
 */
export async function updateTakeInPlace(userId, takeId, patch = {}) {
  const store = await readStore();
  const user = store.users[userId];
  if (!user?.takes?.length) return null;
  const idx = user.takes.findIndex((t) => t.id === takeId);
  if (idx < 0) return null;

  const prev = user.takes[idx];
  const next = {
    ...prev,
    ...patch,
    id: prev.id,
    createdAt: prev.createdAt,
    contentHash: prev.contentHash,
    reanalyzedAt: new Date().toISOString(),
    analysisVersion: (prev.analysisVersion || 1) + 1,
  };
  // Never let a reanalyze wipe identity / script provenance accidentally
  next.question = patch.question ?? prev.question;
  next.scriptText = patch.scriptText ?? prev.scriptText;
  next.practiceMode = patch.practiceMode ?? prev.practiceMode;
  next.practiceGoal = prev.practiceGoal || null;
  next.replayOfTakeId = prev.replayOfTakeId || null;
  next.scriptId = prev.scriptId || null;
  next.situation = patch.situation ?? prev.situation;
  next.jobTitle = patch.jobTitle ?? prev.jobTitle;
  next.job = patch.job ?? prev.job;
  next.transcript = patch.transcript ?? prev.transcript;
  next.transcriptRaw = patch.transcriptRaw ?? prev.transcriptRaw ?? next.transcript;
  next.words = patch.words ?? prev.words;
  next.segments = patch.segments ?? prev.segments;

  user.takes[idx] = next;
  user.updatedAt = next.reanalyzedAt;
  // Recompute axes from full history (same takes, updated observations) — no extra take row
  const axes = computeAxes(user.takes);
  const fresh = newlyUnlockedAxes(user.unlockedAxisIds || [], axes);
  user.unlockedAxisIds = AXIS_IDS.filter((id) => axes.axes[id].unlocked);
  const notify = fresh.filter((id) => !(user.notifiedUnlocks || []).includes(id));
  if (notify.length) {
    user.notifiedUnlocks = [...new Set([...(user.notifiedUnlocks || []), ...notify])];
  }
  await scheduleWrite();
  return {
    take: next,
    axes: { ...axes, newlyUnlocked: notify },
    habitSummary: user.habitSummary || "",
  };
}

/**
 * True when filename is listed on one of this user's takes (clip IDOR guard).
 * @param {string} userId
 * @param {string} filename basename only
 */
export async function userOwnsClipFilename(userId, filename) {
  const name = String(filename || "");
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) {
    return false;
  }
  const user = await getUser(userId);
  if (!user) return false;
  for (const take of user.takes || []) {
    for (const clip of take.clips || []) {
      const url = String(clip.url || "");
      if (!url) continue;
      if (url === `/api/clips/${name}` || url.endsWith(`/${name}`)) return true;
    }
  }
  return false;
}

export async function listHistory(userId) {
  const user = await getUser(userId);
  if (!user) {
    return {
      takes: [],
      turns: [],
      habitSummary: "",
      profile: null,
      axes: computeAxes([]),
      speakingProfile: buildSpeakingProfile([]),
    };
  }
  const axes = computeAxes(user.takes || []);
  return {
    profile: user.profile,
    habitSummary: user.habitSummary,
    unlockedAxisIds: user.unlockedAxisIds || [],
    pendingUnlockNotifications: (user.unlockedAxisIds || []).filter(
      (id) => !(user.notifiedUnlocks || []).includes(id)
    ),
    axes,
    speakingProfile: buildSpeakingProfile(user.takes || [], user.profile?.practiceMode),
    scripts: user.issuedScripts || [],
    takes: (user.takes || []).map((t) => {
      const summary = summarizeTake(t);
      return {
        ...summary,
        feedback: summary.pipelineError ? null : buildTakeFeedback(summary, {
          restored: true,
          previousTakes: (user.takes || []).filter((row) => row.id !== t.id),
        }),
      };
    }),
    turns: user.turns || [],
  };
}

function summarizeTake(t) {
  return {
    id: t.id,
    createdAt: t.createdAt,
    sentAt: t.sentAt || null,
    repliedAt: t.repliedAt || null,
    targetImpression:t.targetImpression ?? t.goal ?? "", listenerImpression:t.listenerImpression || null,
    listenerRequired:t.listenerRequired===true, impressionCoaching:t.impressionCoaching || null, impressionComparison:t.impressionComparison || null, semanticAnalysis:t.semanticAnalysis || null,
    goal: t.goal || "",
    scriptGoal: t.practiceMode === "free" ? "" : t.scriptGoal || t.goal || "",
    practiceGoal: t.practiceGoal || null,
    replayOfTakeId: t.replayOfTakeId || null,
    scriptId: t.scriptId || null,
    status: t.status,
    pipelineError: storedAnalysisFailure(t),
    situation: t.situation,
    practiceMode: t.practiceMode,
    jobTitle: t.jobTitle || t.job || null,
    question: t.question,
    scriptText: t.scriptText,
    transcript: t.transcript,
    feedbackText: t.feedbackText,
    habits: t.habits,
    clips: t.clips,
    coachMode: t.coachMode,
    hasAudio: Boolean(t.wavPath && existsSync(t.wavPath)),
    durationSec: Number.isFinite(Number(t.durationSec)) ? Number(t.durationSec) : null,
    words: (t.words || []).slice(0, 80).map((word) => ({
      word: word.word || word.surface || "",
      start: word.start,
      end: word.end,
    })),
    originalExt: t.originalExt || null,
    reanalyzedAt: t.reanalyzedAt || null,
    observations: {
      rate: t.observations?.rate || null,
      strength: t.observations?.strength
        ? {
            status: t.observations.strength.status,
            relativeDb: t.observations.strength.relativeDb,
            words: (t.observations.strength.words || []).map((w) => ({
              surface: w.surface,
              relativeDb: w.relativeDb,
              start: w.start,
              end: w.end,
              status: w.status,
            })),
          }
        : null,
      fluency: t.observations?.fluency
        ? {
            status: t.observations.fluency.status,
            pauseCount: t.observations.fluency.pauseCount,
            pauseRatio: t.observations.fluency.pauseRatio,
            internalPauses: (t.observations.fluency.internalPauses || []).slice(0, 4).map((p) => ({
              start: p.start,
              end: p.end,
              duration: p.duration,
            })),
          }
        : null,
      formants: t.observations?.formants
        ? {
            status: t.observations.formants.status,
            reason: t.observations.formants.reason,
            engine: t.observations.formants.engine || null,
            vowels: (t.observations.formants.vowels || []).slice(0, 4).map((v) => ({
              vowel: v.vowel ?? null,
              f1: v.f1 ?? null,
              f2: v.f2 ?? null,
              approximate: Boolean(v.approximate),
            })),
          }
        : null,
      pitch: t.observations?.pitch
        ? {
            status: t.observations.pitch.status,
            unit: t.observations.pitch.unit,
            f0: t.observations.pitch.f0 || null,
            endDeltaHz: t.observations.pitch.endDeltaHz ?? null,
            reason: t.observations.pitch.reason || null,
            engine: t.observations.pitch.engine || null,
          }
        : null,
    },
    alignment: t.alignment
      ? {
          mode: t.alignment.mode,
          matchRate: t.alignment.matchRate,
          textComparison: t.alignment.textComparison || null,
          misses: t.alignment.misses,
          note: t.alignment.note,
        }
      : null,
    etri: t.etri
      ? {
          status: t.etri.status,
          reasonCode: t.etri.reasonCode || null,
          reason: t.etri.reason,
          rawScore: t.etri.rawScore ?? null,
          scale: t.etri.scale ?? null,
        }
      : null,
    mode: t.mode,
    sttProvider: t.sttProvider,
    sttMode: t.sttMode || null,
    transcriptIsMock: t.transcriptIsMock === true,
    contentHash: t.contentHash || null,
  };
}

/** Legacy appendTurn → thin wrapper */
export async function appendTurn(userId, turn) {
  const result = await appendTake(userId, {
    scriptText: turn.script,
    transcript: turn.transcript,
    feedbackText: turn.feedbackText,
    habits: turn.habits,
    clips: (turn.clipLabels || []).map((label) => ({ label })),
    mode: turn.mode,
    status: "complete",
  });
  return result.take;
}
