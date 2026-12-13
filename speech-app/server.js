import { analyzeListener, geminiEnabled, clearListenerCache } from './lib/geminiAudio.js';
import {safeListenerDiagnostic,logRecentListenerFailures} from './lib/listenerDiagnostics.js';
import { aggregateImpressions, eligibleNarration } from './lib/listenerImpression.js';
import { analyzeSemantics, summarizeImpressions, impressionComparison } from './lib/impressionCoaching.js';
/**
 * Speech coaching pipeline API + static UI.
 * Env (never hardcode): ELEVENLABS_API_KEY, OPENAI_API_KEY, ETRI_ACCESS_KEY, ETRI_API_URL
 * Missing keys → mock/fallback; app still runs.
 */

import express from "express";
import { normalizeDisplayName } from "./lib/displayName.js";
import { AnalysisError, analysisFailure, requireAnalysisStage, storedAnalysisFailure } from "./lib/analysisFailure.js";
import multer from "multer";
import { mountCorpusImport } from './lib/corpusImport.js';
import path from "node:path";
import fs from "node:fs/promises";
import { existsSync, createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import {
  deleteOwnedTake,
  upsertUser,
  getPriorContext,
  appendTake,
  updateTakeInPlace,
  listHistory,
  getTake,
  getUser,
  ackUnlockNotifications,
  hashContent,
  rememberIssuedScript,
  getIssuedScript,
} from "./lib/store.js";
import { providerStatus, providerStatusAsync, transcribe, generateFeedback } from "./lib/providers.js";
import { trimClips } from "./lib/clips.js";
import { toMonoWav } from "./lib/audio.js";
import { measureRecording } from "./lib/acoustics.js";
import { ensureAihubIndexFromBundle } from "./lib/aihubInterview.js";
import { alignScript } from "./lib/align.js";
import { actualProsodyEvidence } from './lib/prosodyEvidence.js';
import { evaluatePronunciation, probePronunciationAccess, etriEnabled, suspendedEtri } from "./lib/etri.js";
import { pronunciationFailureCode } from './lib/pronunciationStatus.js';
import { buildTakeFeedback } from "./lib/takeFeedback.js";
import { buildSpeakingProfile, explainSpeakingProfile } from "./lib/speakingProfile.js";
import { applyRecommendation, comparePractice } from './lib/personalizedPractice.js';
import { synthesizeSpeech } from "./lib/elevenlabs.js";
import { nextSpoken, peekQueue } from "./lib/scriptQueue.js";
import { promptForUi, speakingText, STRENGTH_DRILL, CONSONANT_DRILLS } from "./lib/scripts.js";
import { generateScripts } from "./lib/scriptGen.js";
import {
  attachPracticeGoal,
  parsePracticeGoal,
  snapshotPracticeGoal,
  strengthTargetsForGoal,
  verifyPracticeGoal,
} from "./lib/practiceGoals.js";
import { vowelTableForUi } from "./lib/vowels.js";
import {
  listProductHopeJobs,
  listCorpusSearchHints,
  resolveJobSelection,
  needsJobDutiesHint,
  occupationAuditIds,
  corpusOccupationIds,
  hopeJobPreservationReport,
  CUSTOM_JOB_ID,
} from "./lib/occupations.js";
import {
  ensureSession,
  requireSession,
  getSessionUserId,
  clearSession,
  ownedMediaFilename,
  isOwnedMediaFilename,
  assertSessionSecretAtBoot,
} from "./lib/session.js";
import { rateLimit } from "./lib/rateLimit.js";
import { consumeDailyBudget } from "./lib/abuseBudget.js";
import { resolveDataDir } from "./lib/dataDir.js";
import { userOwnsClipFilename } from "./lib/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const activeUploads = new Set();
const ASSET_VERSION = "20261214g";
/** Runtime data — local ./data, or /tmp on Grok Build / Vercel. Never statically served. */
const DATA_DIR = resolveDataDir();
if(process.env.NODE_ENV==='production'&&geminiEnabled()) void logRecentListenerFailures();
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const WAV_DIR = path.join(DATA_DIR, "wav");
const CLIPS_DIR = path.join(DATA_DIR, "clips");
const TTS_DIR = path.join(DATA_DIR, "tts");
const TAKES_DIR = path.join(DATA_DIR, "takes");

function lastPracticeGoalId(user) {
  return (
    user?.issuedScripts?.[0]?.practiceGoal?.id ||
    [...(user?.takes || [])].reverse().find((take) => take.practiceGoal?.id)?.practiceGoal?.id ||
    null
  );
}

function recentScriptHints(user) {
  const fromTakes = (user?.takes || []).slice(-6).map((take) => ({
    question: take.question,
    answer: take.scriptText,
  }));
  const fromIssued = (user?.issuedScripts || []).slice(0, 6).map((script) => ({
    question: script.question,
    answer: script.answer,
  }));
  return [...fromTakes, ...fromIssued];
}

function sameText(a, b) {
  return String(a || "").replace(/\s+/g, " ").trim() === String(b || "").replace(/\s+/g, " ").trim();
}

async function resolveBoundGoal({
  userId,
  scriptId,
  scriptText,
  question,
  practiceMode,
  situation,
  claimedGoal,
  replayOfTakeId,
}) {
  if (replayOfTakeId) {
    const original = await getTake(userId, replayOfTakeId);
    if (!original) return { error: 404, reason: "replay take missing" };
    if (original.practiceMode !== practiceMode) return { error: 409, reason: 'replay mode mismatch' };
    return {
      practiceGoal: original.practiceGoal ? snapshotPracticeGoal(original.practiceGoal) : null,
      scriptText: original.practiceMode === "free" ? scriptText : original.scriptText || scriptText,
      question: original.question || question,
      scriptId: original.scriptId || scriptId,
      replayOfTakeId: original.id,
      strengthTargets: strengthTargetsForGoal(original.practiceGoal),
    };
  }

  const issued = scriptId ? await getIssuedScript(userId, scriptId) : null;
  if (issued?.replayOfTakeId) {
    return resolveBoundGoal({
      userId,
      scriptId,
      scriptText,
      question,
      practiceMode,
      situation,
      claimedGoal,
      replayOfTakeId: issued.replayOfTakeId,
    });
  }
  if (issued) {
    if (practiceMode !== "free" && scriptText && issued.answer && !sameText(scriptText, issued.answer)) {
      return { error: 409, reason: "script mismatch" };
    }
    if (question && issued.question && question !== issued.question) {
      return { error: 409, reason: "question mismatch" };
    }
  }

  const scriptForVerify = {
    id: issued?.id || scriptId,
    mode: practiceMode,
    situation,
    answer: issued?.answer || scriptText,
    question: issued?.question || question,
    scriptText: issued?.answer || scriptText,
  };
  const expected = issued
    ? issued.practiceGoal
      ? snapshotPracticeGoal(issued.practiceGoal)
      : null
    : attachPracticeGoal(scriptForVerify).practiceGoal;
  const claimed = parsePracticeGoal(claimedGoal);
  if (claimed) {
    const check = verifyPracticeGoal(scriptForVerify, claimed);
    if (!check.ok || (expected && claimed.id !== expected.id)) {
      return { error: 409, reason: "goal mismatch" };
    }
    for (const target of expected?.targets || []) {
      const hit = (claimed.targets || []).some(
        (item) =>
          item.surfaceText === target.surfaceText &&
          Number(item.occurrence || 1) === Number(target.occurrence || 1)
      );
      if (!hit) return { error: 409, reason: "target mismatch" };
    }
  }

  return {
    practiceGoal: expected,
    scriptText: practiceMode === "free" ? scriptText : scriptForVerify.answer || scriptText,
    question: scriptForVerify.question || question,
    scriptId: scriptForVerify.id || scriptId,
    replayOfTakeId: issued?.replayOfTakeId || null,
    strengthTargets: strengthTargetsForGoal(expected),
  };
}
/** Static assets in public/; HTML shell kept out of public/ so Grok Build does not static-publish. */
const PUBLIC_DIR = path.join(__dirname, "public");
const SHELL_DIR = path.join(__dirname, "shell");

/** Only these UI assets may be served from disk (no express.static on app root). */
const PUBLIC_ASSETS = {
  "/": { dir: SHELL_DIR, file: "index.html" },
  "/index.html": { dir: SHELL_DIR, file: "index.html" },
  "/app.js": { dir: PUBLIC_DIR, file: "app.js" },
  "/styles.css": { dir: PUBLIC_DIR, file: "styles.css" },
  "/favicon.svg": { dir: PUBLIC_DIR, file: "favicon.svg" },
};

/** Prefer session userId; fall back to real client IP (adapter must set req.ip). */
function sessionOrIpKey(req) {
  return (
    getSessionUserId(req) ||
    req.sessionUserId ||
    req.ip ||
    req.socket?.remoteAddress ||
    "anon"
  );
}

const sessionStartLimiter = rateLimit({
  windowMs: 60_000,
  max: () => Number(process.env.RATE_LIMIT_SESSION_START_MAX) || 3,
  message: "session start rate limit exceeded",
  // First visit has no cookie yet — key by client IP.
  keyFn: (req) => req.ip || req.socket?.remoteAddress || "anon",
});

const scriptsNextLimiter = rateLimit({
  windowMs: 60_000,
  max: () => Number(process.env.RATE_LIMIT_SCRIPTS_NEXT_MAX) || 8,
  message: "scripts next rate limit exceeded",
  keyFn: sessionOrIpKey,
});

const analyzeLimiter = rateLimit({
  windowMs: 60_000,
  max: () => Number(process.env.RATE_LIMIT_ANALYZE_MAX) || 2,
  message: "analyze rate limit exceeded",
  keyFn: sessionOrIpKey,
});

const acousticsMeasureLimiter = rateLimit({
  windowMs: 60_000,
  max: () => Number(process.env.RATE_LIMIT_ACOUSTICS_MEASURE_MAX) || 4,
  message: "acoustics measure rate limit exceeded",
  keyFn: (req) => req.ip || req.socket?.remoteAddress || "anon",
});

const ttsLimiter = rateLimit({
  windowMs: 60_000,
  max: () => Number(process.env.RATE_LIMIT_TTS_MAX) || 4,
  message: "tts rate limit exceeded",
  keyFn: sessionOrIpKey,
});

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || "anon";
}

/** Optional shared access code for public demos with bound paid keys. */
function accessCodeOk(req, res) {
  const expected = process.env.SPEECH_ACCESS_CODE?.trim();
  if (!expected) return true;
  const provided = String(
    req.body?.accessCode || req.get("x-speech-access-code") || ""
  ).trim();
  if (provided !== expected) {
    res.status(403).json({ error: "access code required" });
    return false;
  }
  return true;
}

function dailyBudgetOk(req, res, kind) {
  const hit = consumeDailyBudget(clientIp(req), kind);
  if (!hit.ok) {
    res.status(429).json({ error: hit.reason || "daily budget exceeded" });
    return false;
  }
  return true;
}

/** Test helper — clear in-memory limiter windows */
export function _resetApiRateLimitsForTests() {
  for (const mw of [
    sessionStartLimiter,
    scriptsNextLimiter,
    analyzeLimiter,
    acousticsMeasureLimiter,
    ttsLimiter,
  ]) {
    if (typeof mw.reset === "function") mw.reset();
  }
}

/** Lazy mkdir — avoid top-level await so Next can import this module at build. */
let dataDirsReady = null;
function ensureDataDirs() {
  if (!dataDirsReady) {
    dataDirsReady = Promise.all(
      [UPLOAD_DIR, WAV_DIR, CLIPS_DIR, TTS_DIR, TAKES_DIR].map((d) =>
        fs.mkdir(d, { recursive: true })
      )
    );
  }
  return dataDirsReady;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: async (_req, _file, cb) => {
      try {
        await ensureDataDirs();
        cb(null, UPLOAD_DIR);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "") || guessExt(file.mimetype);
      cb(null, `${Date.now()}_${randomUUID().slice(0, 8)}${ext}`);
    },
  }),
  // Tighter upload ceiling to reduce analyze abuse / storage burn.
  limits: { fileSize: 12 * 1024 * 1024 },
});

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
mountCorpusImport(app);

// Never expose runtime data via the web root
app.use("/data", (_req, res) => {
  res.status(404).json({ error: "not found" });
});

app.get("/api/health", async (_req, res) => {
  res.json({
    ok: true,
    runtime: "express",
    accessCodeRequired: Boolean(process.env.SPEECH_ACCESS_CODE?.trim()),
    ts: new Date().toISOString(),
  });
});

/**
 * Acoustics-only measure endpoint (Parselmouth/Praat/local_dsp).
 * Stays available: session cookie OR matching ANALYSIS_WORKER_SECRET.
 * Rate-limited. Does not touch STT / ETRI / GPT. Never disabled when secret unset.
 */
app.post(
  "/api/acoustics/measure",
  acousticsMeasureLimiter,
  async (req, res, next) => {
    const expected = process.env.ANALYSIS_WORKER_SECRET?.trim();
    const provided = req.get("x-analysis-secret") || "";
    if (expected && provided === expected) {
      return next();
    }
    // Keep API open for signed-in users (do not shut it when secret unset)
    return requireSession()(req, res, next);
  },
  upload.single("audio"),
  async (req, res) => {
    const uploaded = req.file;
    if (!uploaded) {
      return res.status(400).json({ ok: false, reason: "audio required" });
    }
    try {
      let ctx = {};
      try {
        ctx = JSON.parse(String(req.body?.context || "{}"));
      } catch {
        ctx = {};
      }
      const wav = await toMonoWav(uploaded.path, WAV_DIR);
      if (!wav.ok || !wav.wavPath) {
        return res.status(422).json({
          ok: false,
          reason: "wav conversion failed",
          via: wav.via || null,
        });
      }
      const measured = await measureRecording(wav.wavPath, {
        script: ctx.script || "",
        transcript: ctx.transcript || "",
        words: ctx.words || [],
        mode: ctx.mode || "read",
        speechStart: ctx.speechStart,
        speechEnd: ctx.speechEnd,
        vowelHint: ctx.vowelHint || null,
        genderGroup: ctx.genderGroup || null,
      });
      res.json({
        ok: measured.valid,
        engine:
          measured.observations?.formants?.engine ||
          measured.observations?.pitch?.engine ||
          null,
        pitch: measured.observations?.pitch || null,
        intensity: measured.observations?.intensityPraat || null,
        formants: measured.observations?.formants || null,
        observations: measured.observations,
        stages: measured.stages,
      });
    } catch (err) {
      console.error("[acoustics/measure]", err);
      res.status(500).json({ ok: false, reason: String(err.message || err) });
    } finally {
      await safeUnlink(uploaded?.path);
    }
  }
);

app.get("/api/vowels", (_req, res) => {
  res.json({ source: "Yoon & Kang 2014", unit: "Hz", vowels: vowelTableForUi() });
});

app.get("/api/occupations", (_req, res) => {
  res.json({
    // Product hope-job suggestions (pre-change placeholders restored)
    occupations: listProductHopeJobs(),
    productHopeJobs: listProductHopeJobs(),
    // AI Hub codes — search metadata / optional hints only
    corpusSearchHints: listCorpusSearchHints(),
    customId: CUSTOM_JOB_ID,
    auditIds: occupationAuditIds(),
    corpusOccupationIds: corpusOccupationIds(),
    preservation: hopeJobPreservationReport(),
  });
});

app.get("/api/scripts", requireSession(), async (req, res) => {
  const situation = req.query.situation === "현장" ? "현장" : "면접";
  const mode =
    situation === "현장"
      ? "field"
      : req.query.mode === "free"
        ? "free"
        : "read";
  const userId = req.sessionUserId;
  const jobTitle = String(req.query.jobTitle || req.query.job || "").trim();
  res.json({
    situation,
    mode,
    queue: await peekQueue(userId, situation, mode, jobTitle),
    strengthDrill: STRENGTH_DRILL,
    consonantDrills: CONSONANT_DRILLS,
  });
});

/**
 * Synchronous script issue (awaits GPT/AI Hub) — usable on serverless where
 * fire-and-forget queue refill does not survive the request.
 */
app.post("/api/scripts/generate", requireSession(), scriptsNextLimiter, async (req, res) => {
  try {
    if (!dailyBudgetOk(req, res, "scripts")) return;
    const body = req.body || {};
    const jobs = resolveJobSelection(body);
    const sit = body.situation === "현장" ? "현장" : "면접";
    const mode =
      sit === "현장" ? "field" : body.practiceMode === "free" ? "free" : "read";
    const user = await getUser(req.sessionUserId);
    const items = await generateScripts({
      situation: sit,
      mode,
      job: jobs.jobTitle || body.job,
      jobTitle: jobs.jobTitle || body.job,
      jobId: jobs.jobId,
      jobSource: jobs.jobSource,
      jobDuties: jobs.jobDuties || body.jobDuties,
      occupationHint: jobs.occupationHint,
      goal: Object.hasOwn(body,"goal") ? body.goal : user?.profile?.goal || "",
      focus: buildSpeakingProfile(user?.takes || [],mode).latestImpressionCoaching?.recommendedAction || "",
      experience: body.experience || "신입",
      lastGoalId: lastPracticeGoalId(user),
      recent: recentScriptHints(user),
    });
    const script = items[0] ? await rememberIssuedScript(req.sessionUserId, items[0]).then(() => items[0]) : null;
    res.json({
      scripts: items,
      script,
      prompt: script ? promptForUi(script) : null,
      speakingText: script ? speakingText(script) : "",
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "script generate failed" });
  }
});

app.post("/api/session/start", sessionStartLimiter, async (req, res) => {
  try {
    if (!accessCodeOk(req, res)) return;
    if (!dailyBudgetOk(req, res, "sessions")) return;
    await ensureAihubIndexFromBundle();
    const body = req.body || {};
    const age = String(body.age || "").trim();
    const jobs = resolveJobSelection(body);
    const situation = body.situation === "현장" ? "현장" : "면접";
    let practiceMode = "read";
    if (situation === "현장") practiceMode = "field";
    else if (body.practiceMode === "free" || body.mode === "free") practiceMode = "free";
    else practiceMode = "read";

    if (!age || !jobs.jobTitle) {
      return res.status(400).json({ error: "age, job required" });
    }

    // Session cookie owns userId — ignore client-supplied body.userId
    const userId = ensureSession(req, res);
    const existingUser = await getUser(userId);
    const profile = {
      displayName: normalizeDisplayName(body.displayName) || existingUser?.profile?.displayName || "",
      age,
      job: jobs.jobTitle,
      jobId: jobs.jobId,
      jobTitle: jobs.jobTitle,
      jobSource: jobs.jobSource,
      jobDuties: jobs.jobDuties,
      occupationHint: jobs.occupationHint,
      situation,
      practiceMode,
      goal: String(Object.hasOwn(body,"goal") ? body.goal : existingUser?.profile?.goal || "").trim().slice(0, 80),
      experience: String(body.experience || "").trim().slice(0, 500),
      genderGroup: body.genderGroup === "female" || body.genderGroup === "male"
        ? body.genderGroup
        : null,
    };
    const user = await upsertUser(userId, profile);
    const script = await nextSpoken(userId, situation, practiceMode, {
      job: jobs.jobTitle,
      jobTitle: jobs.jobTitle,
      jobId: jobs.jobId,
      jobSource: jobs.jobSource,
      jobDuties: jobs.jobDuties,
      occupationHint: jobs.occupationHint,
      goal: profile.goal,
      focus: buildSpeakingProfile(user.takes || [],practiceMode).latestImpressionCoaching?.recommendedAction || "",
      experience: profile.experience,
      lastGoalId: lastPracticeGoalId(user),
      recentScripts: recentScriptHints(user),
    });
    await rememberIssuedScript(userId, script);
    const prior = await getPriorContext(userId);
    const ui = promptForUi(script);

    res.json({
      userId,
      profile,
      script,
      prompt: ui,
      speakingText: speakingText(script),
      queue: await peekQueue(userId, situation, practiceMode, jobs.jobTitle, {
        jobId: jobs.jobId,
        jobSource: jobs.jobSource,
        jobDuties: jobs.jobDuties,
        occupationHint: jobs.occupationHint,
        experience: profile.experience,
      }),
      habitSummary: prior.habitSummary || "",
      takeCount: (user.takes || []).length,
      axes: prior.axes,
      providers: providerStatus(),
      assetVersion: ASSET_VERSION,
      needsJobDuties: needsJobDutiesHint(jobs),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "session start failed" });
  }
});

app.delete('/api/takes/:userId/:takeId',requireSession(),async(req,res)=>{
  try {
  if(req.params.userId!==req.sessionUserId)return res.status(403).json({error:'forbidden'});
  const take=await deleteOwnedTake(req.sessionUserId,req.params.takeId);
  if(!take)return res.status(404).json({error:'not found'});
  await clearListenerCache(req.sessionUserId);
  const candidates=[take.wavPath,path.join(TAKES_DIR,`${take.id}_orig${take.originalExt||''}`),...(take.clips||[]).map(c=>path.join(CLIPS_DIR,path.basename(c.url||'')))];
  for(const candidate of candidates.filter(Boolean)) {
    const resolved=path.resolve(candidate);
    if([WAV_DIR,TAKES_DIR,CLIPS_DIR].some(dir=>path.dirname(resolved)===path.resolve(dir)))await safeUnlink(resolved);
  }
  res.json({ok:true});
  } catch {res.status(500).json({error:'delete failed'});}
});

app.post("/api/session/reset", (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

app.post("/api/scripts/next", requireSession(), scriptsNextLimiter, async (req, res) => {
  try {
    if (!dailyBudgetOk(req, res, "scripts")) return;
    const userId = req.sessionUserId;
    const body = req.body || {};
    const jobs = resolveJobSelection(body);
    const sit = body.situation === "현장" ? "현장" : "면접";
    const mode =
      sit === "현장" ? "field" : body.practiceMode === "free" ? "free" : "read";
    const user = await getUser(userId);
    const script = await nextSpoken(userId, sit, mode, {
      job: jobs.jobTitle || body.job,
      jobTitle: jobs.jobTitle || body.job,
      jobId: jobs.jobId,
      jobSource: jobs.jobSource,
      jobDuties: jobs.jobDuties || body.jobDuties,
      occupationHint: jobs.occupationHint,
      goal: Object.hasOwn(body,"goal") ? body.goal : user?.profile?.goal || "",
      focus: buildSpeakingProfile(user?.takes || [],mode).latestImpressionCoaching?.recommendedAction || "",
      experience: body.experience,
      lastGoalId: lastPracticeGoalId(user),
      recentScripts: recentScriptHints(user),
    });
    await rememberIssuedScript(userId, script);
    res.json({
      script,
      prompt: promptForUi(script),
      speakingText: speakingText(script),
      queue: await peekQueue(userId, sit, mode, jobs.jobTitle || body.job, {
        jobId: jobs.jobId,
        jobSource: jobs.jobSource,
        jobDuties: jobs.jobDuties || body.jobDuties,
        occupationHint: jobs.occupationHint,
        experience: body.experience,
      }),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "next script failed" });
  }
});

app.post("/api/scripts/replay", requireSession(), scriptsNextLimiter, async (req, res) => {
  try {
    const userId = req.sessionUserId;
    const takeId = String(req.body?.takeId || "").trim();
    const take = takeId ? await getTake(userId, takeId) : null;
    if (!take) return res.status(404).json({ error: "take not found" });
    const script = attachPracticeGoal(
      {
        id: take.scriptId || `replay_${take.id}`,
        situation: take.situation,
        mode: take.practiceMode,
        question: take.question || "",
        answer: take.practiceMode === "free" ? "" : take.scriptText || "",
        role: take.situation === "현장" ? "직원" : "지원자",
        jobTitle: take.jobTitle || take.job || null,
        replayOfTakeId: take.id,
        semanticAnalysis:take.semanticAnalysis || null,
      },
      take.practiceGoal ? { replayGoal: take.practiceGoal } : {}
    );
    if (!take.practiceGoal) script.practiceGoal = null;
    await rememberIssuedScript(userId, script);
    res.json({
      script,
      prompt: promptForUi(script),
      speakingText: speakingText(script),
      replayOfTakeId: take.id,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "replay script failed" });
  }
});

app.post('/api/scripts/recommended', requireSession(), scriptsNextLimiter, async (req, res) => {
  try {
    const userId = req.sessionUserId;
    const user = await getUser(userId);
    if (!user) return res.status(404).json({ error: 'session missing' });
    const profile = user.profile || {};
    const mode = profile.situation === '현장' ? 'field' : profile.practiceMode === 'free' ? 'free' : 'read';
    const current = buildSpeakingProfile(user.takes || [], mode).recommendation;
    if (req.body?.recommendationId !== current.id) return res.status(409).json({ error: 'recommendation changed' });
    if (!dailyBudgetOk(req, res, 'scripts')) return;
    if(current.practiceSuggestion==='same_script') {
      const original=await getTake(userId,current.sourceTakeIds?.[0]);
      if(original) {
        const script={id:`replay_${original.id}`,situation:original.situation,mode:original.practiceMode,question:original.question,answer:original.scriptText,practiceGoal:original.practiceGoal,semanticAnalysis:original.semanticAnalysis,replayOfTakeId:original.id,jobTitle:original.jobTitle};
        await rememberIssuedScript(userId,script);
        return res.json({script,prompt:promptForUi(script),speakingText:speakingText(script)});
      }
    }
    const source = await nextSpoken(userId, profile.situation || '면접', mode, { ...profile, focus:current.instruction,
      lastGoalId: lastPracticeGoalId(user), recentScripts: recentScriptHints(user) });
    const script = applyRecommendation({ ...source, id: `practice_${randomUUID()}`, mode }, current);
    await rememberIssuedScript(userId, script);
    res.json({ script, prompt: promptForUi(script), speakingText: speakingText(script) });
  } catch (err) {
    console.error('[recommended practice]', err.message);
    res.status(500).json({ error: 'recommended script unavailable' });
  }
});

app.post('/api/diagnostics/etri', requireSession(), analyzeLimiter, async (req,res) => {
  const result = await probePronunciationAccess();
  const message = result.code === 'disabled' ? 'ETRI는 현재 사용하지 않습니다. 전사·음향 측정·GPT 코칭으로 분석합니다.' : result.code === 'not_rejected' ? 'ETRI 연결 점검 요청이 인증 단계에서 거절되지는 않았어요. 빈 음성으로 연결만 확인했으며 실제 발음평가 성공 여부는 녹음 분석으로 확인해야 해요.'
    : analysisFailure(`etri_${result.code}`).message;
  console.info('[etri-access-check]', JSON.stringify(result));
  res.json({...result,message});
});

app.get("/api/history/:userId", requireSession({ matchParam: "userId" }), async (req, res) => {
  try {
    const hist = await listHistory(req.sessionUserId);
    hist.speakingProfile = {
      ...hist.speakingProfile,
      explanation: await explainSpeakingProfile(hist.speakingProfile),
    };
    res.json(hist);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "history failed" });
  }
});

app.get("/api/takes/:userId/:takeId", requireSession({ matchParam: "userId" }), async (req, res) => {
  try {
    const take = await getTake(req.sessionUserId, req.params.takeId);
    if (!take) return res.status(404).json({ error: "take not found" });
    res.json({ take });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "take failed" });
  }
});

app.post("/api/axes/ack", requireSession(), async (req, res) => {
  try {
    await ackUnlockNotifications(req.sessionUserId);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "ack failed" });
  }
});

/**
 * Reference TTS for current speaking text (applicant/staff line only).
 * Filename encodes owner userId — GET refuses cross-session IDOR.
 */
app.post("/api/tts", requireSession(), ttsLimiter, async (req, res) => {
  try {
    if (!dailyBudgetOk(req, res, "tts")) return;
    const text = String(req.body?.text || "").trim();
    if (!text) return res.status(400).json({ error: "text required" });
    const id = randomUUID().slice(0, 10);
    const filename = ownedMediaFilename("ref", req.sessionUserId, id, "mp3");
    const outPath = path.join(TTS_DIR, filename);
    const result = await synthesizeSpeech(text, outPath);
    if (!result.ok) {
      return res.json({
        ok: false,
        mode: result.mode,
        reason: result.reason || "참고 발화 준비 중",
        message: "예시 음성 준비 중",
      });
    }
    res.json({
      ok: true,
      mode: "live",
      url: `/api/tts/${path.basename(outPath)}`,
      id: path.basename(outPath, ".mp3"),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "tts failed" });
  }
});

app.get("/api/tts/:filename", requireSession(), (req, res) => {
  const name = path.basename(req.params.filename);
  if (!isOwnedMediaFilename(name, "ref", req.sessionUserId, "mp3")) {
    return res.status(403).json({ error: "forbidden" });
  }
  const filePath = path.join(TTS_DIR, name);
  if (!existsSync(filePath)) return res.status(404).json({ error: "not found" });
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(filePath);
});

/**
 * Analyze take: save → mono WAV → STT ∥ acoustics → align → ETRI(scripted) → coach → next script.
 */
app.post(
  "/api/analyze",
  requireSession(),
  analyzeLimiter,
  upload.single("audio"),
  async (req, res) => {
  if (!dailyBudgetOk(req, res, "analyze")) return;
  const uploaded = req.file;
  if (!uploaded) {
    return res.status(400).json({ error: "audio file required (field: audio)" });
  }

  const userId = req.sessionUserId;
  const claimed = String(req.body?.userId || "").trim();
  if (claimed && claimed !== userId) {
    await safeUnlink(uploaded.path);
    return res.status(403).json({ error: "forbidden" });
  }

  const takeId = `take_${randomUUID().slice(0, 12)}`;
  const sentAt = new Date().toISOString();
  const stages = {};
  const tAll = Date.now();
  let failureRecord = null;
  let listenerPromise = null;
  let uploadLock = null;
  let activeStage = "audio";

  try {
    const prior = await getPriorContext(userId);
    const situation =
      req.body.situation === "현장"
        ? "현장"
        : prior.profile?.situation === "현장"
          ? "현장"
          : "면접";
    let practiceMode = req.body.practiceMode || prior.profile?.practiceMode || "read";
    if (situation === "현장") practiceMode = "field";
    else if (practiceMode === "free") practiceMode = "free";
    else practiceMode = "read";

    let question = String(req.body.question || "").trim();
    let scriptText = String(req.body.script || req.body.scriptText || "").trim();
    const scriptId = String(req.body.scriptId || "").trim() || null;
    const replayOfTakeId = String(req.body.replayOfTakeId || "").trim() || null;
    const bound = await resolveBoundGoal({
      userId,
      scriptId,
      scriptText,
      question,
      practiceMode,
      situation,
      claimedGoal: req.body.practiceGoal,
      replayOfTakeId,
    });
    if (bound.error) {
      await safeUnlink(uploaded.path);
      return res.status(bound.error).json({ error: bound.reason || "goal mismatch" });
    }
    question = bound.question;
    scriptText = bound.scriptText;
    const practiceGoal = bound.practiceGoal;
    const verifiedStrengthTargets = bound.strengthTargets || undefined;
    const searchSource = parseJsonObject(req.body.searchSource);
    const generationSource = String(req.body.generationSource || "").trim() || null;
    // Only persist aihub:71592 when a real case was used
    const corpusRaw = String(req.body.corpus || "").trim();
    const corpus =
      corpusRaw === "aihub:71592" && searchSource?.caseId ? corpusRaw : null;
    const aihubCaseId =
      corpus && String(req.body.aihubCaseId || searchSource?.caseId || "").trim()
        ? String(req.body.aihubCaseId || searchSource.caseId).trim()
        : null;
    const jobs = resolveJobSelection({
      jobId: req.body.jobId || prior.profile?.jobId,
      jobTitle: req.body.jobTitle || req.body.job || prior.profile?.jobTitle || prior.profile?.job,
      jobDuties: req.body.jobDuties || prior.profile?.jobDuties,
    });
    const job = jobs.jobTitle || String(req.body.job || prior.profile?.job || "");
    const goal = String(Object.hasOwn(req.body,"goal") ? req.body.goal : prior.profile?.goal || "").trim().slice(0,80);
    const genderGroup =
      req.body.genderGroup === "male" || req.body.genderGroup === "female"
        ? req.body.genderGroup
        : prior.profile?.genderGroup || null;

    if (!prior.profile) {
      await upsertUser(userId, {
        age: String(req.body.age || "?"),
        job: job || "일반",
        jobId: jobs.jobId,
        jobTitle: jobs.jobTitle || job || "일반",
        jobSource: jobs.jobSource,
        jobDuties: jobs.jobDuties,
        occupationHint: jobs.occupationHint,
        situation,
        practiceMode,
        goal,
        genderGroup,
      });
    }

    const fileBuf = await fs.readFile(uploaded.path);
    const contentHash = hashContent(fileBuf);
    const lockKey=`${userId}:${contentHash}`;
    if(activeUploads.has(lockKey)) {await safeUnlink(uploaded.path);return res.status(409).json({message:'같은 녹음을 이미 분석하고 있어요. 잠시 후 기록에서 확인해 주세요.'});}
    const duplicate=prior.takes.find(t=>t.contentHash===contentHash && t.status==='complete' && !storedAnalysisFailure(t) && (t.targetImpression??t.goal??'')===goal && t.scriptText===scriptText && t.practiceGoal?.id===practiceGoal?.id && (!geminiEnabled()||practiceMode==='free'||t.listenerImpression?.status==='valid'));
    if(duplicate) {
      const history=await listHistory(userId),row=history.takes.find(t=>t.id===duplicate.id);
      return res.json({...row,takeId:row.id,axes:history.axes,speakingProfile:history.speakingProfile,providers:providerStatus(),nextScript:null,audio:{takeId:row.id,fullUrl:row.hasAudio?`/api/takes/${userId}/${row.id}/audio`:null},reused:true});
    }
    uploadLock=lockKey;activeUploads.add(uploadLock);
    // Persist original under takes/
    const origDest = path.join(
      TAKES_DIR,
      `${takeId}_orig${path.extname(uploaded.path) || ".webm"}`
    );
    await fs.copyFile(uploaded.path, origDest);
    failureRecord = { id: takeId, status: 'failed', situation, practiceMode, question, scriptText,
      scriptId: bound.scriptId || scriptId, practiceGoal, contentHash, sentAt, targetImpression: goal,
      listenerRequired: geminiEnabled() && eligibleNarration({practiceMode,scriptText,practiceGoal}),
      originalExt: path.extname(uploaded.path), job, jobTitle: jobs.jobTitle || job };


    // ffmpeg mono WAV (no loudness normalize)
    const tWav = Date.now();
    const wav = await toMonoWav(uploaded.path, WAV_DIR);
    stages.wav = {
      ok: wav.ok,
      ms: Date.now() - tWav,
      reason: wav.ok ? null : "ffmpeg mono WAV 실패",
    };
    const wavPath = wav.wavPath;
    if (wavPath) {
      const stableWav = path.join(WAV_DIR, `${takeId}.wav`);
      await fs.rename(wavPath, stableWav).catch(async () => {
        await fs.copyFile(wavPath, stableWav);
      });
      stages.wav.path = stableWav;
    }

    failureRecord.wavPath = stages.wav.path || null;
    requireAnalysisStage('audio', stages.wav);
    activeStage = 'stt';
    const analysisPath = stages.wav.path || uploaded.path;
    const scriptHint =
      practiceMode === "free" ? question : scriptText || question;

    listenerPromise = analyzeListener({userId, wavPath:analysisPath, contentHash, take:{practiceMode,scriptText,practiceGoal}});
    // STT + acoustics in parallel when WAV ready
    const tStt = Date.now();
    const tAc = Date.now();
    const sttPromise = transcribe(analysisPath, uploaded.mimetype, scriptHint, {
      wavDir: null,
    });
    const acPromise = stages.wav.path
      ? measureRecording(stages.wav.path, {
          script: scriptText,
          mode: practiceMode,
          genderGroup,
          strengthTargets: verifiedStrengthTargets,
        })
      : Promise.resolve({
          valid: false,
          reason: "WAV 없음 — 음향 측정 보류",
          observations: {},
          stages: {},
        });

    const [sttResult, acousticResult] = await Promise.allSettled([sttPromise, acPromise]);
    if(acousticResult.status==='fulfilled') Object.assign(failureRecord,{observations:acousticResult.value.observations,durationSec:acousticResult.value.durationSec});
    if(sttResult.status==='fulfilled') Object.assign(failureRecord,{transcript:sttResult.value.text,words:sttResult.value.words,sttMode:sttResult.value.mode,sttProvider:sttResult.value.provider});
    if (sttResult.status !== 'fulfilled') throw new AnalysisError('stt');
    let stt = sttResult.value;
    requireAnalysisStage('stt', stt);
    activeStage = 'acoustics';
    if (acousticResult.status !== 'fulfilled') throw new AnalysisError('acoustics');
    stages.stt = {
      ok: Boolean(stt?.text),
      ms: Date.now() - tStt,
      mode: stt.mode,
      provider: stt.provider || stt.mode,
      reused: Boolean(stt.reused),
    };

    // Compare before measuring: the actual transcript and its timestamps are the basis.
    const alignment = alignScript({ script: scriptText, transcript: stt.text,
      mode: practiceMode, words: stt.words });
    stages.align = { ok: alignment.textComparison?.status !== 'held', ms: 0 };
    // Re-run acoustics with transcript/words once STT done
    let acoustics = acousticResult.value;
    if (stages.wav.path && stt?.text) {
      acoustics = await measureRecording(stages.wav.path, {
        script: scriptText,
        transcript: stt.text,
        words: stt.words,
        mode: practiceMode,
        genderGroup,
        strengthTargets: verifiedStrengthTargets,
      });
    }
    stages.acoustics = {
      ok: acoustics.valid,
      ms: Date.now() - tAc,
      detail: acoustics.stages,
      reason: acoustics.reason,
    };

    requireAnalysisStage('acoustics', acoustics);
    if (!acoustics.observations?.silence?.valid) throw new AnalysisError('acoustics');
    if (process.env.PRAAT_REQUIRED === 'true' && !['parselmouth','praat'].includes(acoustics.observations?.pitch?.engine)) throw new AnalysisError('acoustics');

    // Retain observations for inspection, even when a later stage fails.
    // status remains failed: these records must never unlock axes or generate coaching.
    Object.assign(failureRecord, { observations: acoustics.observations, alignment,
      transcript: stt.text, words: stt.words, sttMode: stt.mode, sttProvider: stt.provider,
      durationSec: acoustics.durationSec, sampleRate: acoustics.sampleRate, clippingRatio: acoustics.clippingRatio });

    // ETRI — scripted only. A failure blocks every axis and coaching, but retains diagnostics.
    activeStage = "etri";
    const tEtri = Date.now();
    let etri = !etriEnabled() ? suspendedEtri() : {
      status: "skipped",
      reason: "WAV 또는 낭독 조건 미충족",
    };
    if (etriEnabled() && stages.wav.path && practiceMode !== "free") {
      etri = await evaluatePronunciation({
        wavPath: stages.wav.path,
        script: stt.text,
        takeId,
        mode: practiceMode,
      });
    }
    stages.etri = { ok: etri.status === "valid", ms: Date.now() - tEtri, status: etri.status, reasonCode:etri.reasonCode };
    console.info('[pronunciation]', JSON.stringify({ status: etri.status, code: pronunciationFailureCode(etri), ms: stages.etri.ms }));

    failureRecord.etri = etri;
    requireAnalysisStage('etri', etri, practiceMode);
    activeStage = 'coach';
    const impressionCompare = actualProsodyEvidence({observations:acoustics.observations, words:stt.words, transcript:stt.text});

    activeStage = 'gemini';
    const listenerImpression = await listenerPromise;
    failureRecord.listenerImpression = listenerImpression;
    stages.gemini = {status:listenerImpression.status,ok:listenerImpression.status==='valid',ms:listenerImpression.elapsedMs||0};
    requireAnalysisStage('gemini',listenerImpression,practiceMode);
    activeStage = 'coach';
    const semanticAnalysis = practiceMode==='free'?null:await analyzeSemantics(scriptText,situation);
    failureRecord.semanticAnalysis = semanticAnalysis;
    const previousPractice = prior.takes.find(t=>t.id===bound.replayOfTakeId);
    const coachInput = {
      targetImpression: goal,
      currentImpression: listenerImpression,
      accumulatedImpression: aggregateImpressions(prior.takes),
      semanticAnalysis,
      durationSec: acoustics.durationSec,
      previousPractice: previousPractice ? {scriptText:previousPractice.scriptText,practiceGoal:previousPractice.practiceGoal,listenerImpression:previousPractice.listenerImpression,impressionCoaching:previousPractice.impressionCoaching,feedbackText:previousPractice.feedbackText,observations:previousPractice.observations} : null,
      verifiedCoaching: (() => {
        const take = { id: takeId, status: 'complete', practiceMode, practiceGoal, question, scriptText,
          replayOfTakeId: bound.replayOfTakeId, transcript: stt.text, words: stt.words, alignment,
          observations: acoustics.observations, sttMode: stt.mode, sttProvider: stt.provider, hasAudio: Boolean(stages.wav.path) };
        const feedback = buildTakeFeedback(take, { previousTakes: prior.takes || [] });
        return { currentGoal: practiceGoal, currentObservation: feedback.observations,
          profileEvidence: buildSpeakingProfile(prior.takes || [], practiceMode).evidence,
          recommendation: practiceGoal?.recommendation || null,
          comparison: comparePractice(take, prior.takes || []),
          purpose: feedback.whyItMatters, nextAction: feedback.nextAction,
          restrictions: ['no_unverified_diagnosis', 'no_personality_inference', 'no_invented_numbers'] };
      })(),
      profile: {
        age: prior.profile?.age || req.body.age || "?",
        job: job || "일반",
        jobTitle: jobs.jobTitle || job || "일반",
        situation,
        goal,
      },
      script: scriptText,
      question,
      practiceMode,
      practiceGoal,
      transcript: stt.text,
      segments: stt.segments,
      words: stt.words,
      alignment,
      observations: acoustics.observations,
      habitSummary: prior.habitSummary,
      recentTurns: prior.recentTurns,
    };

    const tCoach = Date.now();
    let coach;
    try {
      coach = await generateFeedback(coachInput);
    } catch (err) {
      console.error("[analyze] coach", err);
      coach = {
        feedbackText: "코칭 생성 실패 — 측정 카드와 다음 대본은 사용할 수 있습니다.",
        habits: [],
        clips: [],
        mode: "fallback",
      };
    }
    requireAnalysisStage("coach", coach);
    stages.coach = { ok: true, ms: Date.now() - tCoach, mode: coach.mode };

    let clips = [];
    if (coach.clips?.length) {
      clips = await trimClips({
        sourcePath: stages.wav.path || uploaded.path,
        clipsDir: CLIPS_DIR,
        specs: coach.clips,
        userId,
      });
      // Attach takeId so UI stays take-isolated
      clips = clips.map((c) => ({ ...c, takeId }));
    }

    const mode =
      stt.mode === "live" && coach.mode === "live"
        ? "live"
        : stt.mode === "live" || coach.mode === "live"
          ? "partial"
          : "fallback";

    const saved = await appendTake(userId, {
      id: takeId,
      status: "complete",
      situation,
      practiceMode,
      job,
      jobId: jobs.jobId,
      jobTitle: jobs.jobTitle || job,
      jobSource: jobs.jobSource,
      jobDuties: jobs.jobDuties,
      goal,
      scriptGoal: practiceMode === "free" ? "" : goal,
      practiceGoal,
      replayOfTakeId: bound.replayOfTakeId || replayOfTakeId,
      sentAt,
      repliedAt: new Date().toISOString(),
      question,
      scriptText,
      scriptId: bound.scriptId || scriptId,
      searchSource,
      generationSource,
      corpus,
      aihubCaseId,
      contentHash,
      wavPath: stages.wav.path || null,
      durationSec: acoustics.durationSec ?? null,
      sampleRate: acoustics.sampleRate ?? null,
      clippingRatio: acoustics.clippingRatio ?? null,
      originalExt: path.extname(uploaded.path),
      transcript: stt.text,
      transcriptRaw: stt.text,
      words: stt.words,
      segments: stt.segments,
      alignment,
      observations: acoustics.observations,
      etri,
      impressionCompare,
      targetImpression: goal, listenerImpression, listenerRequired:failureRecord.listenerRequired, semanticAnalysis,
      impressionCoaching:coach.impressionCoaching,
      impressionComparison:impressionComparison({...failureRecord,status:"complete",listenerImpression,replayOfTakeId:bound.replayOfTakeId},prior.takes),
      feedbackText: coach.feedbackText,
      habits: coach.habits,
      clips: clips.map(({ id, url, label, reason, start, end, takeId: tid }) => ({
        id,
        url,
        label,
        reason,
        start,
        end,
        takeId: tid,
      })),
      stages: { ...stages, totalMs: Date.now() - tAll },
      mode,
      sttMode: stt.mode,
      coachMode: coach.mode,
      sttProvider: stt.provider || stages.stt.provider,
      transcriptIsMock: (stt.provider || stages.stt.provider) === "mock",
    });

    const afterTakes=(await getPriorContext(userId)).takes;
    if(listenerImpression.status==='valid') {
      const summary=await summarizeImpressions(afterTakes);
      if(summary) await updateTakeInPlace(userId,takeId,{impressionSummary:summary});
    }
    // Keep the next question behind an explicit user choice so this take and the next practice stay separate.
    const nextScript = null;

    res.json({
      takeId,
      mode,
      providers: providerStatus(),
      transcript: stt.text,
      words: stt.words,
      segments: stt.segments,
      alignment,
      observations: acoustics.observations,
      etri: {
        status: etri.status,
        reason: etri.reason,
        rawScore: etri.rawScore ?? null,
        scale: etri.scale ?? null,
        resultCode: etri.resultCode ?? null,
        // Sentence-level vendor fields only — no invented phoneme map
        returnObject: etri.returnObject ?? null,
      },
      impressionCompare,
      listenerImpression, targetImpression:goal, impressionCoaching:coach.impressionCoaching,
      feedbackText: coach.feedbackText,
      habits: coach.habits,
      clips: saved.take.clips,
      question,
      scriptText,
      practiceMode,
      situation,
      practiceGoal,
      replayOfTakeId: bound.replayOfTakeId || replayOfTakeId,
      nextScript,
      nextPrompt: nextScript ? promptForUi(nextScript) : null,
      speakingText: nextScript ? speakingText(nextScript) : "",
      axes: saved.axes,
      habitSummary: saved.habitSummary || "",
      sttMode: stt.mode,
      sttProvider: stt.provider || stages.stt.provider,
      transcriptIsMock: (stt.provider || stages.stt.provider) === "mock",
      coachMode: coach.mode,
      createdAt: saved.take.createdAt,
      sentAt: saved.take.sentAt,
      repliedAt: saved.take.repliedAt,
      speakingProfile: await (async () => {
        const profile = buildSpeakingProfile((await getPriorContext(userId)).takes || []);
        return { ...profile, explanation: await explainSpeakingProfile(profile) };
      })(),
      feedback: buildTakeFeedback(
        {
          ...saved.take,
          observations: acoustics.observations,
          etri,
          alignment,
          transcript: stt.text,
          scriptText,
          question,
          practiceMode,
          practiceGoal,
          status: "complete",
          hasAudio: Boolean(stages.wav.path),
          transcriptIsMock: (stt.provider || stages.stt.provider) === "mock",
          sttProvider: stt.provider || stages.stt.provider,
          sttMode: stt.mode,
        },
        { previousTakes: prior.takes || [], hasAudio: Boolean(stages.wav.path) }
      ),
      stages: saved.take.stages,
      audio: {
        takeId,
        fullUrl: stages.wav.path ? `/api/takes/${userId}/${takeId}/audio` : null,
      },
      assetVersion: ASSET_VERSION,
    });
  } catch (err) {
    const failure = err instanceof AnalysisError ? err.failure : analysisFailure(activeStage);
    console.error('[analyze-failed]', JSON.stringify({ takeId, code: failure.code }));
    let recordingSaved = false;
    if (failureRecord) {
      if(listenerPromise) failureRecord.listenerImpression=await listenerPromise;
      if(failure.code==='gemini') console.error('[gemini-failed]',JSON.stringify(safeListenerDiagnostic(failureRecord.listenerImpression)));
      try {
        await appendTake(userId, { ...failureRecord, pipelineError: failure,
          repliedAt: new Date().toISOString(), stages: { ...stages, totalMs: Date.now() - tAll },
          feedbackText: '', mode: 'failed' });
        recordingSaved = true;
      } catch { console.error('[analyze-failed] recording persistence failed'); }
    }
    let measurementDetails = [];
    if (recordingSaved) {
      try { measurementDetails = buildSpeakingProfile((await getPriorContext(userId)).takes || []).measurementDetails; }
      catch { /* Preserve the original failure even if diagnostic loading fails. */ }
    }
    res.status(503).json({ error: 'analysis_unavailable', ...failure, takeId, recordingSaved, measurementDetails });
  } finally {
    if(uploadLock)activeUploads.delete(uploadLock);
    await safeUnlink(uploaded.path);
  }
});

/**
 * Re-analyze acoustics only for an existing take: reuse transcript/words/ETRI/GPT.
 * WAV→Parselmouth/local_dsp only. Does not append a new take (no double count).
 */
app.post(
  "/api/takes/:userId/:takeId/reanalyze",
  requireSession({ matchParam: "userId" }),
  analyzeLimiter,
  async (req, res) => {
    const userId = req.sessionUserId;
    const takeId = req.params.takeId;
    const stages = {};
    const tAll = Date.now();
    try {
      const take = await getTake(userId, takeId);
      if (!take) return res.status(404).json({ error: "take not found" });

      const previousFailure = storedAnalysisFailure(take);
      if (previousFailure) return res.status(503).json({ error: 'analysis_unavailable', ...previousFailure, takeId });
      const practiceMode = take.practiceMode || "read";
      const scriptText = take.scriptText || "";
      const genderGroup =
        req.body?.genderGroup === "male" || req.body?.genderGroup === "female"
          ? req.body.genderGroup
          : null;

      // Resolve audio: prefer stored wav, else original under takes/
      let sourcePath = take.wavPath && existsSync(take.wavPath) ? take.wavPath : null;
      if (!sourcePath) {
        const origGuess = path.join(TAKES_DIR, `${takeId}_orig${take.originalExt || ".webm"}`);
        if (existsSync(origGuess)) sourcePath = origGuess;
      }
      if (!sourcePath) {
        return res.status(409).json({
          error: "audio missing",
          reason: "원본/WAV가 서버에 없음 — 서버리스 /tmp가 비었거나 다른 인스턴스입니다. 같은 기기 세션에서 방금 녹음한 카드만 재분석 가능합니다.",
          takeId,
          failedAt: "audio_resolve",
        });
      }

      const tWav = Date.now();
      const wav = await toMonoWav(sourcePath, WAV_DIR);
      stages.wav = {
        ok: wav.ok,
        ms: Date.now() - tWav,
        via: wav.via || null,
        reason: wav.ok ? null : "ffmpeg mono WAV 실패",
      };
      let wavPath = wav.wavPath;
      if (wavPath) {
        const stableWav = path.join(WAV_DIR, `${takeId}.wav`);
        await fs.rename(wavPath, stableWav).catch(async () => {
          await fs.copyFile(wavPath, stableWav);
        });
        wavPath = stableWav;
        stages.wav.path = wavPath;
      }

      if (!wavPath) {
        return res.status(422).json({
          error: "wav conversion failed",
          failedAt: "ffmpeg",
          stages,
          takeId,
        });
      }

      const tAc = Date.now();
      const acoustics = await measureRecording(wavPath, {
        script: scriptText,
        transcript: take.transcript || "",
        words: take.words || [],
        mode: practiceMode,
        genderGroup,
        vowelHint: req.body?.vowelHint || null,
        strengthTargets: strengthTargetsForGoal(take.practiceGoal) || undefined,
      });
      stages.acoustics = {
        ok: acoustics.valid,
        ms: Date.now() - tAc,
        detail: acoustics.stages,
        reason: acoustics.reason,
      };

      requireAnalysisStage("acoustics", acoustics);
      const alignment = take.alignment || alignScript({
        script: scriptText,
        transcript: take.transcript || "",
        mode: practiceMode,
        words: take.words || [],
      });
      stages.align = { ok: true, ms: 0, reusedTranscript: true };

      // Acoustics-only: never re-call ETRI / STT / GPT
      const etri = take.etri || {
        status: "skipped",
        reason: "재분석은 음향만 — 기존 ETRI 없음",
        takeId,
      };
      stages.etri = {
        ok: etri.status === "valid",
        ms: 0,
        status: etri.status,
        reused: true,
        skippedRecall: true,
      };

      const saved = await updateTakeInPlace(userId, takeId, {
        wavPath,
        durationSec: acoustics.durationSec ?? take.durationSec ?? null,
        observations: acoustics.observations,
        etri,
        alignment,
        stages: {
          ...(take.stages || {}),
          reanalyze: { ...stages, totalMs: Date.now() - tAll },
        },
        // Keep STT provenance; mark reanalyze engine
        reanalyzeMode: "reuse_transcript",
        repliedAt: new Date().toISOString(),
      });

      if (!saved) {
        return res.status(500).json({ error: "update failed", takeId });
      }

      res.json({
        takeId,
        reusedTranscript: true,
        reanalyzedAt: saved.take.reanalyzedAt,
        observations: acoustics.observations,
        etri: {
          status: etri.status,
          reason: etri.reason,
          rawScore: etri.rawScore ?? null,
          scale: etri.scale ?? null,
          resultCode: etri.resultCode ?? null,
          returnObject: etri.returnObject ?? null,
          reused: Boolean(stages.etri?.reused),
        },
        alignment,
        practiceMode,
        scriptText,
        question: take.question || "",
        createdAt: saved.take.createdAt,
        sentAt: saved.take.sentAt || take.sentAt || null,
        repliedAt: saved.take.repliedAt || null,
        goal: saved.take.goal || "",
        scriptGoal: saved.take.scriptGoal || "",
        transcript: take.transcript || "",
        transcriptIsMock: saved.take.transcriptIsMock === true,
        sttProvider: saved.take.sttProvider,
        sttMode: saved.take.sttMode,
        status: saved.take.status,
        clips: saved.take.clips,
        feedbackText: saved.take.feedbackText,
        practiceGoal: saved.take.practiceGoal || null,
        feedback: buildTakeFeedback(
          {
            ...saved.take,
            hasAudio: Boolean(saved.take.wavPath),
          },
          {
            restored: false,
            hasAudio: Boolean(saved.take.wavPath),
            previousTakes: ((await getPriorContext(userId)).takes || []).filter((row) => row.id !== takeId),
          }
        ),
        speakingProfile: await (async () => {
          const profile = buildSpeakingProfile((await getPriorContext(userId)).takes || []);
          return { ...profile, explanation: await explainSpeakingProfile(profile) };
        })(),
        axes: saved.axes,
        stages: saved.take.stages,
        audio: {
          takeId,
          fullUrl: `/api/takes/${userId}/${takeId}/audio`,
        },
        assetVersion: ASSET_VERSION,
        providers: await providerStatusAsync(),
      });
    } catch (err) {
      const failure = err instanceof AnalysisError ? err.failure : analysisFailure('acoustics');
      console.error('[reanalyze-failed]', JSON.stringify({takeId,code:failure.code}));
      res.status(503).json({ error: 'analysis_unavailable', ...failure, takeId });
    }
  }
);

/** Full take audio (WAV) — take-isolated playback */
app.get(
  "/api/takes/:userId/:takeId/audio",
  requireSession({ matchParam: "userId" }),
  async (req, res) => {
  try {
    const take = await getTake(req.sessionUserId, req.params.takeId);
    if (!take?.wavPath || !existsSync(take.wavPath)) {
      return res.status(404).json({ error: "audio not found" });
    }
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "private, max-age=3600");
    createReadStream(take.wavPath).pipe(res);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "audio failed" });
  }
});

app.get("/api/clips/:filename", requireSession(), async (req, res) => {
  const name = path.basename(req.params.filename);
  const userId = req.sessionUserId;
  const nameOwned = isOwnedMediaFilename(name, "clip", userId, "mp3");
  const storeOwned = nameOwned ? true : await userOwnsClipFilename(userId, name);
  if (!nameOwned && !storeOwned) {
    // Invalid shape or another session's clip — do not leak existence.
    if (!/^clip_[a-zA-Z0-9_-]+\.mp3$/.test(name)) {
      return res.status(400).json({ error: "invalid clip name" });
    }
    return res.status(403).json({ error: "forbidden" });
  }
  const filePath = path.join(CLIPS_DIR, name);
  if (!existsSync(filePath)) return res.status(404).json({ error: "not found" });
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(filePath);
});

// Allowlisted public UI only — never express.static on package root / data / lib
app.get(Object.keys(PUBLIC_ASSETS), (req, res) => {
  const asset = PUBLIC_ASSETS[req.path] || PUBLIC_ASSETS["/"];
  const filePath = path.join(asset.dir, asset.file);
  if (/\.(js|css)$/.test(asset.file)) {
    res.setHeader("Cache-Control", "no-cache");
  }
  res.sendFile(filePath);
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "not found" });
  }
  res.status(404).type("text").send("Not found");
});

export { app, PUBLIC_ASSETS, DATA_DIR };

function startServer() {
  assertSessionSecretAtBoot();
  ensureDataDirs()
    .catch((err) => console.error("[data dirs]", err))
    .finally(() => {
      /* continue listen even if mkdir raced */
    });
  app.listen(PORT, "0.0.0.0", () => {
    const status = providerStatus();
    console.log(`speech-coach listening on http://127.0.0.1:${PORT}`);
    console.log(
      `providers: stt=${status.stt} llm=${status.llm} tts=${status.tts} etri=${status.etri} mode=${status.mode}`
    );
  });
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) startServer();

function guessExt(mime) {
  if (!mime) return ".webm";
  if (mime.includes("mp4") || mime.includes("m4a")) return ".m4a";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("ogg")) return ".ogg";
  return ".webm";
}

function parseJsonArray(raw) {
  if (!raw) return undefined;
  if (Array.isArray(raw)) return raw.map(String);
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : undefined;
  } catch {
    return String(raw)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
}

function parseJsonObject(raw) {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(String(raw));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

async function safeUnlink(p) {
  try {
    await fs.unlink(p);
  } catch {
    /* ignore */
  }
}

