/**
 * Whisper-compatible STT. Uses OpenAI Audio Transcriptions when OPENAI_API_KEY is set.
 * Falls back to a deterministic mock transcript (no fake "model training").
 */

import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const OPENAI_URL = "https://api.openai.com/v1/audio/transcriptions";

/**
 * @returns {boolean}
 */
export function hasLiveStt() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/**
 * Normalize audio to 16k mono wav via ffmpeg when available.
 * @param {string} inputPath
 * @param {string} outPath
 * @returns {Promise<boolean>} true if normalized file written
 */
export function normalizeAudio(inputPath, outPath) {
  return new Promise((resolve) => {
    const args = [
      "-y",
      "-i",
      inputPath,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "pcm_s16le",
      outPath,
    ];
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    proc.stderr.on("data", (d) => {
      err += d.toString();
    });
    proc.on("error", () => resolve(false));
    proc.on("close", (code) => {
      if (code === 0) resolve(true);
      else {
        console.warn("[stt] ffmpeg normalize failed", err.slice(-400));
        resolve(false);
      }
    });
  });
}

/**
 * @param {string} filePath
 * @param {string} [mimeType]
 * @param {string} [scriptHint]
 * @returns {Promise<{
 *   text: string,
 *   segments: Array<{ start: number, end: number, text: string }>,
 *   words: Array<{ start: number, end: number, word: string }>,
 *   mode: "live" | "fallback",
 *   duration?: number
 * }>}
 */
export async function transcribe(filePath, mimeType = "audio/webm", scriptHint = "") {
  if (!hasLiveStt()) {
    return mockTranscript(scriptHint);
  }

  const apiKey = process.env.OPENAI_API_KEY.trim();
  const dir = path.dirname(filePath);
  const normalized = path.join(dir, `norm_${path.basename(filePath)}.wav`);
  const ok = await normalizeAudio(filePath, normalized);
  const uploadPath = ok ? normalized : filePath;
  const uploadName = ok ? "audio.wav" : path.basename(filePath);
  const uploadMime = ok ? "audio/wav" : mimeType;

  try {
    const buf = await fs.readFile(uploadPath);
    const form = new FormData();
    form.append("file", new Blob([buf], { type: uploadMime }), uploadName);
    form.append("model", "whisper-1");
    form.append("language", "ko");
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
    form.append("timestamp_granularities[]", "word");
    if (scriptHint) {
      form.append("prompt", scriptHint.slice(0, 800));
    }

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
        }))
      : [];

    return {
      text: String(data.text || "").trim(),
      segments,
      words,
      duration: typeof data.duration === "number" ? data.duration : undefined,
      mode: "live",
    };
  } catch (err) {
    console.error("[stt] request failed", err);
    return mockTranscript(scriptHint);
  } finally {
    if (ok) {
      fs.unlink(normalized).catch(() => {});
    }
  }
}

/**
 * @param {string} scriptHint
 */
function mockTranscript(scriptHint) {
  const text =
    scriptHint?.trim() ||
    "안녕하세요. 저는 귀사의 비전과 팀 문화에 깊이 공감하여 지원했습니다.";
  // Synthetic segment timestamps so clip trimming can still be demoed offline.
  const words = text.split(/\s+/).filter(Boolean);
  const wordDur = 0.35;
  const wordObjs = words.map((word, i) => ({
    word,
    start: +(i * wordDur).toFixed(2),
    end: +((i + 1) * wordDur).toFixed(2),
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
  };
}
