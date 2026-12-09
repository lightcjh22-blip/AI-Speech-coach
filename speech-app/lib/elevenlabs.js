/**
 * ElevenLabs Scribe STT + TTS. Env: ELEVENLABS_API_KEY only (never hardcode).
 * Spec STT settings: language_code=kor, timestamps_granularity=word, no_verbatim=false.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { toMonoWav } from "./audio.js";

const STT_URL = "https://api.elevenlabs.io/v1/speech-to-text";
const TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";

export function hasElevenLabs() {
  return Boolean(process.env.ELEVENLABS_API_KEY?.trim());
}

/**
 * @param {string} filePath
 * @param {string} [mimeType]
 * @param {string} [scriptHint]
 * @param {{ wavDir?: string }} [opts]
 */
export async function transcribeScribe(filePath, mimeType = "audio/webm", scriptHint = "", opts = {}) {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("ELEVENLABS_API_KEY missing");
  }

  let uploadPath = filePath;
  let uploadName = path.basename(filePath);
  let uploadMime = mimeType;
  let normalizedTemp = null;

  if (opts.wavDir) {
    const norm = await toMonoWav(filePath, opts.wavDir);
    if (norm.ok && norm.wavPath) {
      uploadPath = norm.wavPath;
      uploadName = "audio.wav";
      uploadMime = "audio/wav";
      normalizedTemp = norm.wavPath;
    }
  }

  try {
    const buf = await fs.readFile(uploadPath);
    const form = new FormData();
    form.append("file", new Blob([buf], { type: uploadMime }), uploadName);
    form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v1");
    form.append("language_code", "kor");
    form.append("timestamps_granularity", "word");
    // Preserve hesitations / fillers
    form.append("tag_audio_events", "true");
    if (scriptHint) {
      // Some Scribe deployments accept a prompt-like field; ignore if rejected.
      form.append("file_format", "other");
    }

    const res = await fetch(STT_URL, {
      method: "POST",
      headers: { "xi-api-key": apiKey },
      body: form,
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`ElevenLabs STT ${res.status}: ${body.slice(0, 400)}`);
    }

    const data = await res.json();
    return normalizeScribeResponse(data);
  } finally {
    // Keep analysis WAV if caller owns it; only delete if we created a sibling temp outside takes
    if (normalizedTemp && opts.deleteTempWav) {
      await fs.unlink(normalizedTemp).catch(() => {});
    }
  }
}

/**
 * Map ElevenLabs STT JSON → common { text, words, segments, duration, mode }.
 * Do NOT truncate word arrays (spec: past helpers capped at 80 — avoid that).
 */
export function normalizeScribeResponse(data) {
  const text = String(data.text || data.transcript || "").trim();
  const wordsRaw = data.words || data.word_timestamps || data.alignment?.words || [];
  const words = (Array.isArray(wordsRaw) ? wordsRaw : [])
    .map((w) => {
      if (!w || typeof w !== "object") return null;
      const word = String(w.word || w.text || "").trim();
      const start = Number(w.start ?? w.start_time ?? w.startTime);
      const end = Number(w.end ?? w.end_time ?? w.endTime);
      if (!word || !Number.isFinite(start) || !Number.isFinite(end)) return null;
      const type = w.type || (word.match(/^[\s.…]|silence|music/i) ? "non_speech" : "word");
      return { word, start, end, type };
    })
    .filter(Boolean);

  // Speech words only for syllable-ish metrics; keep full list for fillers
  const speechWords = words.filter((w) => w.type !== "non_speech" && w.word.trim());

  const segments = [];
  if (speechWords.length) {
    const chunk = 12;
    for (let i = 0; i < speechWords.length; i += chunk) {
      const slice = speechWords.slice(i, i + chunk);
      segments.push({
        start: slice[0].start,
        end: slice[slice.length - 1].end,
        text: slice.map((w) => w.word).join(" "),
      });
    }
  }

  const duration =
    typeof data.duration === "number"
      ? data.duration
      : speechWords.length
        ? speechWords[speechWords.length - 1].end
        : undefined;

  return {
    text,
    words: speechWords.length ? words : speechWords,
    wordsAll: words,
    segments,
    duration,
    mode: "live",
    provider: "elevenlabs",
    rawPreserved: true,
  };
}

/**
 * TTS for reference utterance [참고 발화 듣기].
 * @param {string} text
 * @param {string} outPath
 * @returns {Promise<{ ok: boolean, path?: string, mode: string, reason?: string }>}
 */
export async function synthesizeSpeech(text, outPath) {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, mode: "fallback", reason: "ELEVENLABS_API_KEY 없음" };
  }
  if (!String(text || "").trim()) {
    return { ok: false, mode: "fallback", reason: "빈 텍스트" };
  }

  const voiceId = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
  const modelId = process.env.ELEVENLABS_TTS_MODEL || "eleven_multilingual_v2";

  try {
    const res = await fetch(`${TTS_URL}/${voiceId}`, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: String(text).slice(0, 2500),
        model_id: modelId,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      return {
        ok: false,
        mode: "fallback",
        reason: `TTS ${res.status}: ${body.slice(0, 200)}`,
      };
    }
    const ab = await res.arrayBuffer();
    await fs.writeFile(outPath, Buffer.from(ab));
    return { ok: true, path: outPath, mode: "live" };
  } catch (err) {
    return { ok: false, mode: "fallback", reason: String(err.message || err) };
  }
}
