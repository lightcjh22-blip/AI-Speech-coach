/**
 * ffmpeg mono PCM WAV prep + local PCM inspection (duration, silence, clipping, RMS).
 * Does NOT normalize loudness before strength measures — convert format only.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

/**
 * Prefer system ffmpeg; fall back to ffmpeg-static binary (publish hosts).
 * @returns {string|null}
 */
export function resolveFfmpegBin() {
  if (process.env.FFMPEG_PATH?.trim()) return process.env.FFMPEG_PATH.trim();
  try {
    const staticBin = require("ffmpeg-static");
    if (staticBin && typeof staticBin === "string") return staticBin;
  } catch {
    /* optional dependency path */
  }
  return "ffmpeg";
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{ ok: boolean, stderr: string }>}
 */
function run(cmd, args) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("error", (err) => resolve({ ok: false, stderr: String(err) }));
    proc.on("close", (code) => resolve({ ok: code === 0, stderr }));
  });
}

export async function ffmpegAvailable() {
  const bin = resolveFfmpegBin();
  const r = await run(bin, ["-version"]);
  return r.ok;
}

/**
 * If input is already mono PCM s16le @ 16 kHz WAV, copy it for analysis
 * without ffmpeg (publish hosts may lack ffmpeg).
 * @param {string} inputPath
 * @param {string} outDir
 * @returns {Promise<{ ok: boolean, wavPath: string | null, via?: string }>}
 */
export async function copyAnalysisWavIfReady(inputPath, outDir) {
  try {
    const buf = await fs.readFile(inputPath);
    if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
      return { ok: false, wavPath: null };
    }
    let offset = 12;
    let sampleRate = 0;
    let channels = 0;
    let bitsPerSample = 0;
    let hasData = false;
    while (offset + 8 <= buf.length) {
      const id = buf.toString("ascii", offset, offset + 4);
      const size = buf.readUInt32LE(offset + 4);
      const start = offset + 8;
      if (id === "fmt " && size >= 16) {
        channels = buf.readUInt16LE(start + 2);
        sampleRate = buf.readUInt32LE(start + 4);
        bitsPerSample = buf.readUInt16LE(start + 14);
      } else if (id === "data") {
        hasData = size > 0;
      }
      offset = start + size + (size % 2);
    }
    if (!(hasData && channels === 1 && sampleRate === 16000 && bitsPerSample === 16)) {
      return { ok: false, wavPath: null };
    }
    await fs.mkdir(outDir, { recursive: true });
    const wavPath = path.join(outDir, `take_${randomUUID().slice(0, 10)}.wav`);
    await fs.copyFile(inputPath, wavPath);
    return { ok: true, wavPath, via: "pcm_wav_passthrough" };
  } catch {
    return { ok: false, wavPath: null };
  }
}

/**
 * Convert to 16 kHz mono PCM WAV for analysis. No loudness compression.
 * Prefers passthrough when the upload is already analysis-ready PCM WAV.
 * @param {string} inputPath
 * @param {string} outDir
 * @returns {Promise<{ ok: boolean, wavPath: string | null, stderr?: string, via?: string }>}
 */
export async function toMonoWav(inputPath, outDir) {
  const ready = await copyAnalysisWavIfReady(inputPath, outDir);
  if (ready.ok) return ready;

  await fs.mkdir(outDir, { recursive: true });
  const wavPath = path.join(outDir, `take_${randomUUID().slice(0, 10)}.wav`);
  const bin = resolveFfmpegBin();
  const result = await run(bin, [
    "-y",
    "-i",
    inputPath,
    "-ac",
    "1",
    "-ar",
    "16000",
    "-c:a",
    "pcm_s16le",
    wavPath,
  ]);
  if (!result.ok) {
    console.warn("[audio] toMonoWav failed", result.stderr.slice(-400));
    await fs.unlink(wavPath).catch(() => {});
    return { ok: false, wavPath: null, stderr: result.stderr, via: "ffmpeg_failed" };
  }
  return {
    ok: true,
    wavPath,
    via: bin === "ffmpeg" ? "ffmpeg" : "ffmpeg_static",
  };
}

/** Path helper for callers that need the package root. */
export function speechAppRoot() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
}

/**
 * Parse a PCM s16le WAV (mono preferred).
 * @param {string} wavPath
 * @returns {Promise<{
 *   sampleRate: number,
 *   channels: number,
 *   samples: Float32Array,
 *   durationSec: number
 * }>}
 */
export async function readPcmWav(wavPath) {
  const buf = await fs.readFile(wavPath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error("not a RIFF wav");
  }
  let offset = 12;
  let sampleRate = 16000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    if (id === "fmt ") {
      channels = buf.readUInt16LE(chunkStart + 2);
      sampleRate = buf.readUInt32LE(chunkStart + 4);
      bitsPerSample = buf.readUInt16LE(chunkStart + 14);
    } else if (id === "data") {
      dataOffset = chunkStart;
      dataSize = size;
      break;
    }
    offset = chunkStart + size + (size % 2);
  }
  if (dataOffset < 0) throw new Error("wav data chunk missing");

  const frameBytes = (bitsPerSample / 8) * channels;
  const frameCount = Math.floor(dataSize / frameBytes);
  const samples = new Float32Array(frameCount);
  if (bitsPerSample === 16) {
    for (let i = 0; i < frameCount; i++) {
      // Mixdown if multi-channel: take first channel only (analysis uses mono).
      const s = buf.readInt16LE(dataOffset + i * frameBytes);
      samples[i] = s / 32768;
    }
  } else {
    throw new Error(`unsupported bitsPerSample ${bitsPerSample}`);
  }
  return {
    sampleRate,
    channels,
    samples,
    durationSec: frameCount / sampleRate,
  };
}

/**
 * RMS of a sample slice.
 * @param {Float32Array} samples
 * @param {number} startIdx
 * @param {number} endIdx
 */
export function rmsSlice(samples, startIdx, endIdx) {
  const a = Math.max(0, Math.floor(startIdx));
  const b = Math.min(samples.length, Math.ceil(endIdx));
  if (b <= a) return 0;
  let sum = 0;
  for (let i = a; i < b; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (b - a));
}

/**
 * Relative dB = 20 * log10(segmentRms / referenceRms).
 * Spec acceptance: 2× RMS → ≈ +6.02 dB.
 */
export function relativeDb(segmentRms, referenceRms) {
  if (!(segmentRms > 0) || !(referenceRms > 0)) return null;
  return 20 * Math.log10(segmentRms / referenceRms);
}

/**
 * Detect voiced/silence using energy. silenceThreshold default ~0.15s windows.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ silenceDb?: number, minSilenceSec?: number, frameSec?: number }} [opts]
 */
export function detectSilences(samples, sampleRate, opts = {}) {
  const frameSec = opts.frameSec ?? 0.02;
  const minSilenceSec = opts.minSilenceSec ?? 0.15;
  const silenceDb = opts.silenceDb ?? -35;
  const frame = Math.max(1, Math.floor(sampleRate * frameSec));
  const energies = [];
  for (let i = 0; i + frame <= samples.length; i += frame) {
    const r = rmsSlice(samples, i, i + frame);
    const db = r > 0 ? 20 * Math.log10(r) : -120;
    energies.push({ t: i / sampleRate, db, voiced: db > silenceDb });
  }

  // Trim leading/trailing silence for speech span.
  let firstVoiced = energies.findIndex((e) => e.voiced);
  let lastVoiced = -1;
  for (let i = energies.length - 1; i >= 0; i--) {
    if (energies[i].voiced) {
      lastVoiced = i;
      break;
    }
  }
  if (firstVoiced < 0 || lastVoiced < 0) {
    return {
      valid: false,
      reason: "완전 무음 또는 발성 미검출",
      speechStart: null,
      speechEnd: null,
      internalPauses: [],
      pauseCount: 0,
      pauseRatio: null,
      clippingRatio: clippingRatio(samples),
    };
  }

  const speechStart = energies[firstVoiced].t;
  const speechEnd = energies[lastVoiced].t + frameSec;
  const internal = [];
  let runStart = null;
  for (let i = firstVoiced; i <= lastVoiced; i++) {
    if (!energies[i].voiced) {
      if (runStart == null) runStart = energies[i].t;
    } else if (runStart != null) {
      const end = energies[i].t;
      const dur = end - runStart;
      if (dur >= minSilenceSec) {
        internal.push({ start: runStart, end, duration: +dur.toFixed(3) });
      }
      runStart = null;
    }
  }

  const speechDur = Math.max(1e-6, speechEnd - speechStart);
  const pauseTotal = internal.reduce((s, p) => s + p.duration, 0);

  return {
    valid: true,
    reason: null,
    speechStart: +speechStart.toFixed(3),
    speechEnd: +speechEnd.toFixed(3),
    internalPauses: internal,
    pauseCount: internal.length,
    pauseRatio: +(pauseTotal / speechDur).toFixed(4),
    clippingRatio: clippingRatio(samples),
  };
}

function clippingRatio(samples) {
  if (!samples.length) return 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) >= 0.99) clipped++;
  }
  return clipped / samples.length;
}

/**
 * RMS over voiced frames only (for relative strength baseline).
 */
export function voicedRms(samples, sampleRate, silence) {
  if (!silence?.valid) return rmsSlice(samples, 0, samples.length);
  const start = Math.floor(silence.speechStart * sampleRate);
  const end = Math.ceil(silence.speechEnd * sampleRate);
  // Exclude internal pauses roughly by re-scanning.
  const frame = Math.max(1, Math.floor(sampleRate * 0.02));
  let sum = 0;
  let n = 0;
  for (let i = start; i + frame <= end; i += frame) {
    const r = rmsSlice(samples, i, i + frame);
    const db = r > 0 ? 20 * Math.log10(r) : -120;
    if (db > -35) {
      sum += r * r;
      n++;
    }
  }
  return n ? Math.sqrt(sum / n) : 0;
}
