/**
 * Speech coach API + static UI.
 * Env:
 *   OPENAI_API_KEY     — optional; without it STT/LLM use mock/fallback
 *   OPENAI_CHAT_MODEL  — optional (default gpt-4o-mini)
 *   SPEECH_STT_PROVIDER / SPEECH_LLM_PROVIDER — optional (default openai)
 *   PORT               — default 8787
 *   SPEECH_DATA_DIR    — JSON store directory
 */

import express from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import { upsertUser, getPriorContext, appendTurn, listHistory } from "./lib/store.js";
import { providerStatus, transcribe, generateFeedback } from "./lib/providers.js";
import { trimClips } from "./lib/clips.js";
import { scriptsFor, pickScript } from "./lib/scripts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const UPLOAD_DIR = path.join(__dirname, "data", "uploads");
const CLIPS_DIR = path.join(__dirname, "data", "clips");

await fs.mkdir(UPLOAD_DIR, { recursive: true });
await fs.mkdir(CLIPS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "") || guessExt(file.mimetype);
      cb(null, `${Date.now()}_${randomUUID().slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    providers: providerStatus(),
    ffmpegHint: "clips require ffmpeg on PATH",
  });
});

app.get("/api/scripts", (req, res) => {
  const situation = String(req.query.situation || "면접");
  res.json({ situation, scripts: scriptsFor(situation) });
});

/**
 * Create / refresh learner profile. Client keeps userId in localStorage.
 */
app.post("/api/session/start", async (req, res) => {
  try {
    const { age, job, situation } = req.body || {};
    if (!age || !job || !situation) {
      return res.status(400).json({ error: "age, job, situation required" });
    }
    const userId = String(req.body.userId || "").trim() || `u_${randomUUID().slice(0, 12)}`;
    const profile = {
      age: String(age).trim(),
      job: String(job).trim().slice(0, 40),
      situation: situation === "발표" ? "발표" : "면접",
    };
    const user = await upsertUser(userId, profile);
    const script = pickScript(profile.situation, user.turns.length);
    const prior = await getPriorContext(userId);
    res.json({
      userId,
      profile,
      script,
      scripts: scriptsFor(profile.situation),
      habitSummary: prior.habitSummary || "",
      turnCount: user.turns.length,
      providers: providerStatus(),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "session start failed" });
  }
});

app.get("/api/history/:userId", async (req, res) => {
  try {
    const history = await listHistory(req.params.userId);
    res.json(history);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "history failed" });
  }
});

/**
 * Analyze uploaded / recorded audio → STT → coach → optional clips.
 */
app.post("/api/analyze", upload.single("audio"), async (req, res) => {
  const uploaded = req.file;
  if (!uploaded) {
    return res.status(400).json({ error: "audio file required (field: audio)" });
  }

  const userId = String(req.body.userId || "").trim();
  const script = String(req.body.script || "").trim();
  if (!userId || !script) {
    await safeUnlink(uploaded.path);
    return res.status(400).json({ error: "userId and script required" });
  }

  try {
    const prior = await getPriorContext(userId);
    const profile = prior.profile || {
      age: String(req.body.age || ""),
      job: String(req.body.job || ""),
      situation: String(req.body.situation || "면접"),
    };
    if (!prior.profile && profile.age && profile.job) {
      await upsertUser(userId, {
        age: profile.age,
        job: profile.job,
        situation: profile.situation === "발표" ? "발표" : "면접",
      });
    }

    const stt = await transcribe(uploaded.path, uploaded.mimetype, script);
    const coach = await generateFeedback({
      profile: {
        age: profile.age || "?",
        job: profile.job || "일반",
        situation: profile.situation === "발표" ? "발표" : "면접",
      },
      script,
      transcript: stt.text,
      segments: stt.segments,
      habitSummary: prior.habitSummary,
      recentTurns: prior.recentTurns,
      scriptPool: scriptsFor(profile.situation === "발표" ? "발표" : "면접"),
    });

    let clips = [];
    if (coach.clips?.length && (stt.segments?.length || stt.words?.length)) {
      clips = await trimClips({
        sourcePath: uploaded.path,
        clipsDir: CLIPS_DIR,
        specs: coach.clips,
      });
    }

    const mode =
      stt.mode === "live" && coach.mode === "live"
        ? "live"
        : stt.mode === "live" || coach.mode === "live"
          ? "partial"
          : "fallback";

    await appendTurn(userId, {
      script,
      transcript: stt.text,
      feedbackText: coach.feedbackText,
      habits: coach.habits,
      clipLabels: clips.map((c) => c.label),
      mode,
    });

    const updated = await getPriorContext(userId);

    res.json({
      mode,
      providers: providerStatus(),
      transcript: stt.text,
      segments: stt.segments,
      feedbackText: coach.feedbackText,
      habits: coach.habits,
      clips: clips.map(({ id, url, label, reason, start, end }) => ({
        id,
        url,
        label,
        reason,
        start,
        end,
      })),
      nextScript: coach.nextScript,
      habitSummary: updated.habitSummary || "",
      sttMode: stt.mode,
      coachMode: coach.mode,
      clipsTrimmed: clips.length > 0,
    });
  } catch (err) {
    console.error("[analyze]", err);
    res.status(500).json({ error: "analyze failed" });
  } finally {
    // Keep original upload briefly for debugging? Delete to save disk.
    // Clips are separate files; original can go.
    await safeUnlink(uploaded.path);
  }
});

app.get("/api/clips/:filename", async (req, res) => {
  const name = path.basename(req.params.filename);
  if (!/^clip_[a-zA-Z0-9_-]+\.mp3$/.test(name)) {
    return res.status(400).json({ error: "invalid clip name" });
  }
  const filePath = path.join(CLIPS_DIR, name);
  if (!existsSync(filePath)) {
    return res.status(404).json({ error: "not found" });
  }
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.sendFile(filePath);
});

// Static UI (same folder). API routes above take precedence.
app.use(express.static(__dirname, { extensions: ["html"] }));

app.listen(PORT, "0.0.0.0", () => {
  const status = providerStatus();
  console.log(`speech-coach listening on http://127.0.0.1:${PORT}`);
  console.log(
    `providers: stt=${status.stt} llm=${status.llm} mode=${status.mode} hasKey=${status.hasApiKey}`
  );
});

function guessExt(mime) {
  if (!mime) return ".webm";
  if (mime.includes("mp4") || mime.includes("m4a")) return ".m4a";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("ogg")) return ".ogg";
  return ".webm";
}

async function safeUnlink(p) {
  try {
    await fs.unlink(p);
  } catch {
    /* ignore */
  }
}
