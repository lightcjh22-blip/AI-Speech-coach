/**
 * Local acoustic measures for a take (ports measure_recording concepts).
 * Formants via optional Praat CLI; otherwise deferred with honest status.
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {
  readPcmWav,
  detectSilences,
  rmsSlice,
  relativeDb,
  voicedRms,
} from "./audio.js";
import { countSyllables, findWordSpan, tokenizeWords } from "./align.js";
import { vowelDelta } from "./vowels.js";

let praatCached = null;

async function praatAvailable() {
  if (praatCached != null) return praatCached;
  praatCached = await new Promise((resolve) => {
    const proc = spawn("praat", ["--version"], { stdio: ["ignore", "ignore", "pipe"] });
    proc.on("error", () => resolve(false));
    proc.on("close", (code) => resolve(code === 0));
  });
  return praatCached;
}

/**
 * @param {string} wavPath
 * @param {{
 *   script?: string,
 *   transcript?: string,
 *   words?: Array<{ word: string, start: number, end: number }>,
 *   mode?: string,
 *   genderGroup?: "male"|"female"|null,
 *   strengthTargets?: string[]
 * }} ctx
 */
export async function measureRecording(wavPath, ctx = {}) {
  const stages = {
    load: { ok: false, ms: 0 },
    silence: { ok: false, ms: 0 },
    rate: { ok: false, ms: 0 },
    strength: { ok: false, ms: 0 },
    formants: { ok: false, ms: 0, deferred: false },
  };

  let samples;
  let sampleRate;
  let durationSec;
  const t0 = Date.now();
  try {
    const wav = await readPcmWav(wavPath);
    samples = wav.samples;
    sampleRate = wav.sampleRate;
    durationSec = wav.durationSec;
    stages.load = { ok: true, ms: Date.now() - t0 };
  } catch (err) {
    return {
      valid: false,
      reason: `WAV 로드 실패: ${err.message}`,
      stages,
      observations: {},
    };
  }

  const t1 = Date.now();
  const silence = detectSilences(samples, sampleRate);
  stages.silence = { ok: silence.valid, ms: Date.now() - t1, reason: silence.reason };

  const transcript = ctx.transcript || "";
  const spokenSyllables = countSyllables(transcript);
  let rate = null;
  const t2 = Date.now();
  if (silence.valid && spokenSyllables > 0) {
    const dur = silence.speechEnd - silence.speechStart;
    if (dur > 0) {
      rate = {
        syllablesPerSec: +(spokenSyllables / dur).toFixed(3),
        spokenSyllables,
        speechStart: silence.speechStart,
        speechEnd: silence.speechEnd,
        durationSec: +dur.toFixed(3),
        status: "valid",
      };
      stages.rate = { ok: true, ms: Date.now() - t2 };
    }
  }
  if (!rate) {
    stages.rate = {
      ok: false,
      ms: Date.now() - t2,
      reason: silence.valid ? "음절 수 부족" : silence.reason,
    };
    rate = {
      syllablesPerSec: null,
      spokenSyllables,
      speechStart: silence.speechStart,
      speechEnd: silence.speechEnd,
      durationSec: null,
      status: "held",
      reason: stages.rate.reason,
    };
  }

  // Strength: two word spans in same take.
  const t3 = Date.now();
  const strength = measureStrength(samples, sampleRate, silence, ctx);
  stages.strength = {
    ok: strength.status === "valid",
    ms: Date.now() - t3,
    reason: strength.reason || null,
  };

  // Fluency from silence analysis
  const fluency = silence.valid
    ? {
        status: "valid",
        pauseCount: silence.pauseCount,
        pauseRatio: silence.pauseRatio,
        internalPauses: silence.internalPauses,
        fillers: detectFillers(ctx.words, transcript),
      }
    : {
        status: "held",
        reason: silence.reason,
        pauseCount: null,
        pauseRatio: null,
        internalPauses: [],
        fillers: [],
      };

  // Formants — optional Praat; else deferred
  const t4 = Date.now();
  const formants = await measureFormants(wavPath, ctx);
  stages.formants = {
    ok: formants.status === "valid",
    ms: Date.now() - t4,
    deferred: formants.status === "deferred",
    reason: formants.reason || null,
  };

  return {
    valid: true,
    reason: null,
    durationSec,
    sampleRate,
    clippingRatio: silence.clippingRatio,
    stages,
    observations: {
      rate,
      strength,
      fluency,
      formants,
      silence,
    },
  };
}

function measureStrength(samples, sampleRate, silence, ctx) {
  const targets =
    ctx.strengthTargets?.length >= 2
      ? ctx.strengthTargets.slice(0, 2)
      : pickStrengthTargets(ctx.script || ctx.transcript || "");

  if (targets.length < 2) {
    return {
      status: "held",
      reason: "비교할 어절 2개를 찾지 못함 — ‘예약/변경’ 전용 과제 권장",
      words: [],
      relativeDb: [],
    };
  }

  const base = voicedRms(samples, sampleRate, silence);
  if (!(base > 0)) {
    return {
      status: "held",
      reason: "기준 RMS 0 — 잡음/무음",
      words: [],
      relativeDb: [],
    };
  }

  const wordsOut = [];
  for (const surface of targets) {
    const span = findWordSpan(ctx.words, surface);
    if (!span || !(span.end > span.start)) {
      wordsOut.push({
        surface,
        status: "held",
        reason: "단어 경계 불확실",
        rms: null,
        relativeDb: null,
        start: null,
        end: null,
      });
      continue;
    }
    const rms = rmsSlice(samples, span.start * sampleRate, span.end * sampleRate);
    const rel = relativeDb(rms, base);
    wordsOut.push({
      surface,
      status: rel == null ? "held" : "valid",
      reason: rel == null ? "상대 dB 계산 불가" : null,
      rms,
      relativeDb: rel == null ? null : +rel.toFixed(2),
      start: span.start,
      end: span.end,
      approximate: span.approximate,
    });
  }

  const validWords = wordsOut.filter((w) => w.status === "valid");
  if (validWords.length < 2) {
    return {
      status: "held",
      reason: "같은 녹음에서 유효 어절 2개 미확보",
      words: wordsOut,
      relativeDb: wordsOut.map((w) => w.relativeDb),
    };
  }

  return {
    status: "valid",
    reason: null,
    words: wordsOut,
    relativeDb: wordsOut.map((w) => w.relativeDb),
    note: `${validWords[1].surface} 대비 ${validWords[0].surface} 상대 세기 측정`,
  };
}

function pickStrengthTargets(text) {
  const tokens = tokenizeWords(text);
  // Prefer known contrast pair if present
  const hasReserve = tokens.find((t) => t.includes("예약"));
  const hasChange = tokens.find((t) => t.includes("변경"));
  if (hasReserve && hasChange) return [hasReserve, hasChange];
  if (tokens.length >= 2) return [tokens[0], tokens[1]];
  return tokens.slice(0, 2);
}

function detectFillers(words, transcript) {
  const fillers = [];
  const patterns = ["어", "음", "그", "저", "어…", "음…"];
  if (words?.length) {
    for (const w of words) {
      const bare = String(w.word || "").replace(/[.…]+/g, "");
      if (patterns.includes(bare)) {
        fillers.push({
          word: w.word,
          start: w.start,
          end: w.end,
          kind: "filler_candidate",
        });
      }
    }
  } else {
    for (const p of ["어…", "음…", " 어 ", " 음 "]) {
      if (String(transcript).includes(p.trim())) {
        fillers.push({ word: p.trim(), start: null, end: null, kind: "text_only" });
      }
    }
  }
  return fillers;
}

/**
 * Formant extraction — Praat if present; else deferred (not fake scores).
 */
async function measureFormants(wavPath, ctx) {
  const hasPraat = await praatAvailable();
  if (!hasPraat) {
    return {
      status: "deferred",
      reason: "Praat/Parselmouth 미설치 — 모음 F1·F2 로컬 측정 보류. 표 비교 UI는 준비됨.",
      vowels: [],
      engine: null,
    };
  }

  // Minimal Praat script: report mean F1/F2 of whole file as placeholder probe.
  // Real vowel-boundary tracking needs labeled spans; we mark as approximate.
  try {
    const scriptPath = path.join(path.dirname(wavPath), `praat_${Date.now()}.praat`);
    const outPath = path.join(path.dirname(wavPath), `formants_${Date.now()}.txt`);
    const praatScript = `
Read from file: "${wavPath.replace(/\\/g, "/")}"
To Formant (burg): 0.0, 5, 5500, 0.025, 50
f1 = Get mean: 1, 0, 0, "Hertz"
f2 = Get mean: 2, 0, 0, "Hertz"
writeFileLine: "${outPath.replace(/\\/g, "/")}", string$(f1) + " " + string$(f2)
`;
    await fs.writeFile(scriptPath, praatScript, "utf8");
    await new Promise((resolve) => {
      const proc = spawn("praat", ["--run", scriptPath], { stdio: "ignore" });
      proc.on("error", () => resolve());
      proc.on("close", () => resolve());
    });
    const raw = await fs.readFile(outPath, "utf8").catch(() => "");
    await fs.unlink(scriptPath).catch(() => {});
    await fs.unlink(outPath).catch(() => {});
    const [f1s, f2s] = raw.trim().split(/\s+/);
    const f1 = Number(f1s);
    const f2 = Number(f2s);
    if (!Number.isFinite(f1) || !Number.isFinite(f2)) {
      return {
        status: "held",
        reason: "Praat 출력 파싱 실패",
        vowels: [],
        engine: "praat",
      };
    }
    // Without vowel labels we cannot unlock axes honestly — store probe only.
    const group = ctx.genderGroup || null;
    const probe = {
      vowel: null,
      f1,
      f2,
      approximate: true,
      note: "전체 구간 평균 — 모음 경계 미확정, 축 해금 근거로 쓰지 않음",
      deltas: group
        ? null
        : null,
    };
    return {
      status: "held",
      reason: "모음 경계 미확정 — 유효 모음 관측으로 승격하지 않음",
      vowels: [probe],
      engine: "praat",
    };
  } catch (err) {
    return {
      status: "held",
      reason: `Praat 실행 실패: ${err.message}`,
      vowels: [],
      engine: "praat",
    };
  }
}

/**
 * Manual / test path: inject a validated vowel measure (e.g. unit tests).
 * @param {string} vowel
 * @param {"male"|"female"} group
 * @param {{ f1: number, f2: number }} measured
 */
export function vowelMeasure(vowel, group, measured) {
  const delta = vowelDelta(vowel, group, measured);
  if (!delta) return { status: "held", reason: "알 수 없는 모음/집단" };
  return {
    status: "valid",
    vowel,
    group,
    f1: measured.f1,
    f2: measured.f2,
    deltaHz: delta.deltaHz,
    reference: delta.reference,
  };
}
