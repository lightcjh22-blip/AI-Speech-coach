/**
 * STT facade internals: prefer ElevenLabs Scribe, then OpenAI Whisper, then mock.
 * Full word arrays preserved (no 80-word cap).
 */

import fs from "node:fs/promises";
import path from "node:path";
import { hasElevenLabs, transcribeScribe } from "./elevenlabs.js";
import { toMonoWav } from "./audio.js";

const OPENAI_URL = "https://api.openai.com/v1/audio/transcriptions";

export function hasLiveStt() {
  return hasElevenLabs() || Boolean(process.env.OPENAI_API_KEY?.trim());
}

export function sttBackend() {
  const pref = (process.env.SPEECH_STT_PROVIDER || "elevenlabs").toLowerCase();
  if (pref === "openai" && process.env.OPENAI_API_KEY?.trim()) return "openai";
  if (hasElevenLabs()) return "elevenlabs";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "mock";
}

/**
 * @param {string} filePath
 * @param {string} [mimeType]
 * @param {string} [scriptHint]
 * @param {{ wavDir?: string, existingStt?: object|null }} [opts]
 */
export async function transcribe(filePath, mimeType = "audio/webm", scriptHint = "", opts = {}) {
  // Reuse existing transcript when present (spec: don't re-bill)
  if (opts.existingStt?.text && (opts.existingStt.words || opts.existingStt.segments)) {
    return {
      ...opts.existingStt,
      mode: opts.existingStt.mode || "live",
      reused: true,
    };
  }

  const backend = sttBackend();
  if (backend === "elevenlabs") {
    try {
      return await transcribeScribe(filePath, mimeType, scriptHint, {
        wavDir: opts.wavDir,
      });
    } catch (err) {
      console.error("[stt] ElevenLabs failed, trying OpenAI/mock", err.message || err);
      if (process.env.OPENAI_API_KEY?.trim()) {
        return whisperTranscribe(filePath, mimeType, scriptHint, opts.wavDir);
      }
      return mockTranscript(scriptHint);
    }
  }

  if (backend === "openai") {
    return whisperTranscribe(filePath, mimeType, scriptHint, opts.wavDir);
  }

  return mockTranscript(scriptHint);
}

async function whisperTranscribe(filePath, mimeType, scriptHint, wavDir) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  let uploadPath = filePath;
  let uploadName = path.basename(filePath);
  let uploadMime = mimeType;
  let tempWav = null;

  if (wavDir) {
    const norm = await toMonoWav(filePath, wavDir);
    if (norm.ok && norm.wavPath) {
      tempWav = norm.wavPath;
      uploadPath = norm.wavPath;
      uploadName = "audio.wav";
      uploadMime = "audio/wav";
    }
  }

  try {
    const buf = await fs.readFile(uploadPath);
    const form = new FormData();
    form.append("file", new Blob([buf], { type: uploadMime }), uploadName);
    form.append("model", "whisper-1");
    form.append("language", "ko");
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
    form.append("timestamp_granularities[]", "word");
    if (scriptHint) form.append("prompt", scriptHint.slice(0, 800));

    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });

    if (!res.ok) {
      const body = await res.text();
      console.error("[stt] OpenAI error", res.status, body.slice(0, 500));
      return mockTranscript(scriptHint);
    }

    const data = await res.json();
    const segments = Array.isArray(data.segments)
      ? data.segments.map((s) => ({
          start: Number(s.start) || 0,
          end: Number(s.end) || 0,
          text: String(s.text || "").trim(),
        }))
      : [];
    const words = Array.isArray(data.words)
      ? data.words.map((w) => ({
          start: Number(w.start) || 0,
          end: Number(w.end) || 0,
          word: String(w.word || "").trim(),
          type: "word",
        }))
      : [];

    return {
      text: String(data.text || "").trim(),
      segments,
      words,
      duration: typeof data.duration === "number" ? data.duration : undefined,
      mode: "live",
      provider: "openai",
      wavPath: tempWav,
    };
  } catch (err) {
    console.error("[stt] whisper failed", err);
    return mockTranscript(scriptHint);
  }
}

function mockTranscript(scriptHint) {
  const text =
    scriptHint?.trim() ||
    "먼저 주문 내역을 확인하겠습니다. 언제 받을 수 있는지 확인한 뒤 안내하겠습니다.";
  const words = text.split(/\s+/).filter(Boolean);
  const wordDur = 0.35;
  const wordObjs = words.map((word, i) => ({
    word,
    start: +(i * wordDur).toFixed(2),
    end: +((i + 1) * wordDur).toFixed(2),
    type: "word",
  }));
  const mid = Math.max(1, Math.floor(words.length / 2));
  const segments = [
    {
      start: 0,
      end: +(mid * wordDur).toFixed(2),
      text: words.slice(0, mid).join(" "),
    },
    {
      start: +(mid * wordDur).toFixed(2),
      end: +(words.length * wordDur).toFixed(2),
      text: words.slice(mid).join(" "),
    },
  ];
  return {
    text,
    segments,
    words: wordObjs,
    duration: words.length * wordDur,
    mode: /** @type {"fallback"} */ ("fallback"),
    provider: "mock",
  };
}

/** @deprecated use toMonoWav from audio.js — kept for import compatibility */
export { toMonoWav as normalizeAudio } from "./audio.js";
