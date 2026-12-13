/**
 * Local acoustic measures for a take (ports measure_recording concepts).
 * Pitch / intensity / formants via Praat CLI or Parselmouth (Python).
 * `deferred` is only returned when neither engine is available — never treated as done.
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  readPcmWav,
  detectSilences,
  rmsSlice,
  relativeDb,
  voicedRms,
  speechAppRoot,
} from "./audio.js";
import { countSyllables, findWordSpan, tokenizeWords } from "./align.js";
import { vowelDelta } from "./vowels.js";
import { measureLocalPitch, measureLocalIntensity } from "./localDsp.js";
import { ensureParselmouthRuntime } from "./parselmouthRuntime.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let praatCached = null;
let parselmouthCached = null;
/** @type {string|null} */
let parselmouthPython = null;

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
 * True when a Python that can `import parselmouth` is available
 * (system, PYTHON_BIN, or extracted bundled runtime).
 */
export async function parselmouthAvailable() {
  if (parselmouthCached != null) return parselmouthCached;
  const script = path.join(speechAppRoot(), "scripts", "parselmouth_measure.py");
  try {
    await fs.access(script);
  } catch {
    parselmouthCached = false;
    return false;
  }

  const runtime = await ensureParselmouthRuntime();
  const bins = [];
  if (runtime.ok && runtime.python) bins.push(runtime.python);
  bins.push("python3");

  for (const bin of bins) {
    const ok = await new Promise((resolve) => {
      const proc = spawn(bin, ["-c", "import parselmouth; print('ok')"], {
        stdio: ["ignore", "pipe", "ignore"],
      });
      let out = "";
      proc.stdout.on("data", (d) => {
        out += d.toString();
      });
      proc.on("error", () => resolve(false));
      proc.on("close", (code) => resolve(code === 0 && out.includes("ok")));
    });
    if (ok) {
      parselmouthPython = bin;
      parselmouthCached = true;
      return true;
    }
  }
  parselmouthCached = false;
  parselmouthPython = null;
  return false;
}

/** Known public acoustics worker — used only to rewrite a mis-set coach self-URL. */
const SPEECH_ACOUSTICS_WORKER_HOST = "https://speech-acoustics.apps.grok.bot";

/**
 * Resolve remote measure endpoint from ANALYSIS_WORKER_URL only.
 * Unset → no remote upload (local / deferred). When set but pointed at the
 * coach app (common misbind), rewrite to the acoustics worker host so
 * measure does not 404 / silently skip.
 * @returns {string|null}
 */
export function resolveAnalysisWorkerEndpoint() {
  const raw = process.env.ANALYSIS_WORKER_URL?.trim() || "";
  if (!raw) return null;
  let base = raw.replace(/\/$/, "");
  try {
    const u = new URL(base);
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1") return null;
    // Never call the coach app as the acoustics worker
    if (host.includes("speech-coach")) {
      base = SPEECH_ACOUSTICS_WORKER_HOST;
    }
  } catch {
    return null;
  }
  base = base.replace(/\/$/, "");
  if (base.endsWith("/api/acoustics/measure")) return base;
  // Strip accidental /api/health or other paths
  base = base.replace(/\/api\/.*$/, "");
  return `${base}/api/acoustics/measure`;
}

/**
 * Optional remote analysis worker — only when ANALYSIS_WORKER_URL is set.
 * Context omits transcript/script text (acoustic timing hints only).
 * @param {string} wavPath
 * @param {object} ctx
 */
async function measureViaWorker(wavPath, ctx) {
  const endpoint = resolveAnalysisWorkerEndpoint();
  if (!endpoint) return null;
  try {
    const buf = await fs.readFile(wavPath);
    const form = new FormData();
    form.append("audio", new Blob([buf], { type: "audio/wav" }), "take.wav");
    form.append(
      "context",
      JSON.stringify({
        speechStart: ctx.speechStart ?? null,
        speechEnd: ctx.speechEnd ?? null,
        vowelHint: ctx.vowelHint ?? null,
        mode: ctx.mode || "read",
        genderGroup: ctx.genderGroup || null,
      })
    );
    const headers = {};
    if (process.env.ANALYSIS_WORKER_SECRET?.trim()) {
      headers["x-analysis-secret"] = process.env.ANALYSIS_WORKER_SECRET.trim();
    }
    const res = await fetch(endpoint, {
      method: "POST",
      body: form,
      headers,
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      let detail = "";
      try {
        detail = await res.text();
      } catch {
        /* ignore */
      }
      let host = "worker";
      try {
        host = new URL(endpoint).host;
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        reason: `분석 워커 HTTP ${res.status} (${host})${detail ? `: ${detail.slice(0, 120)}` : ""}`,
        engine: "worker",
      };
    }
    const data = await res.json();
    if (!data?.ok) {
      return {
        ok: false,
        reason: data?.reason || "분석 워커 측정 실패",
        engine: data?.engine || "worker",
      };
    }
    return { ok: true, ...data, engine: data.engine || "parselmouth" };
  } catch (err) {
    return { ok: false, reason: `분석 워커 호출 실패: ${err.message}`, engine: "worker" };
  }
}

async function measureViaParselmouth(wavPath, ctx) {
  const script = path.join(speechAppRoot(), "scripts", "parselmouth_measure.py");
  if (!(await parselmouthAvailable()) || !parselmouthPython) {
    return { ok: false, reason: "Parselmouth runtime 없음", engine: "parselmouth" };
  }
  const payload = JSON.stringify({
    speechStart: ctx.speechStart ?? null,
    speechEnd: ctx.speechEnd ?? null,
    vowelHint: ctx.vowelHint ?? null,
  });
  return new Promise((resolve) => {
    const proc = spawn(parselmouthPython, [script, wavPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("error", (err) =>
      resolve({ ok: false, reason: `python3 spawn: ${err.message}`, engine: "parselmouth" })
    );
    proc.on("close", (code) => {
      try {
        const data = JSON.parse(stdout || "{}");
        if (!data.ok) {
          resolve({
            ok: false,
            reason: data.reason || `parselmouth exit ${code}`,
            engine: "parselmouth",
            stderr: stderr.slice(-300),
          });
          return;
        }
        resolve(data);
      } catch (err) {
        resolve({
          ok: false,
          reason: `parselmouth JSON 파싱 실패: ${err.message}`,
          engine: "parselmouth",
          stderr: (stdout + stderr).slice(-400),
        });
      }
    });
    proc.stdin.write(payload);
    proc.stdin.end();
  });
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

  // Pitch / intensity / formants — worker → Parselmouth → Praat → local_dsp
  const t4 = Date.now();
  const advanced = await measureAdvancedAcoustics(wavPath, {
    ...ctx,
    speechStart: silence.speechStart,
    speechEnd: silence.speechEnd,
    samples,
    sampleRate,
  });
  const formants = advanced.formants;
  const pitch = advanced.pitch;
  const intensityPraat = advanced.intensity;
  stages.formants = {
    ok: formants.status === "valid",
    ms: Date.now() - t4,
    deferred: formants.status === "deferred",
    reason: formants.reason || null,
    engine: formants.engine || null,
  };
  stages.pitch = {
    ok: pitch?.status === "valid",
    ms: Date.now() - t4,
    reason: pitch?.reason || null,
    engine: pitch?.engine || null,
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
      pitch,
      intensityPraat,
      silence,
    },
  };
}

/**
 * Prefer in-process Parselmouth/Praat, then explicit ANALYSIS_WORKER_URL
 * (+ secret), then local_dsp for F0/intensity only.
 */
async function measureAdvancedAcoustics(wavPath, ctx) {
  const deferred = {
    pitch: {
      status: "deferred",
      reason: "Praat/Parselmouth·분석 워커 없음 — F0 미측정",
      unit: "Hz",
      engine: null,
    },
    intensity: {
      status: "deferred",
      reason: "Praat/Parselmouth·분석 워커 없음 — 세기 미측정",
      unit: "dB",
      engine: null,
    },
    formants: {
      status: "deferred",
      reason: "Praat/Parselmouth 미설치 — 모음 F1·F2 로컬 측정 보류. deferred는 미완료.",
      vowels: [],
      engine: null,
    },
  };

  let lastWorkerFail = null;

  if (await parselmouthAvailable()) {
    const pm = await measureViaParselmouth(wavPath, ctx);
    if (pm.ok) {
      return {
        pitch: pm.pitch || deferred.pitch,
        intensity: pm.intensity || deferred.intensity,
        formants: pm.formants || deferred.formants,
      };
    }
    deferred.formants.reason = pm.reason || deferred.formants.reason;
    deferred.pitch.reason = pm.reason || deferred.pitch.reason;
  }

  if (await praatAvailable()) {
    const formants = await measureFormantsPraatCli(wavPath, ctx);
    const pitch =
      ctx.samples && ctx.sampleRate
        ? measureLocalPitch(ctx.samples, ctx.sampleRate, ctx)
        : deferred.pitch;
    const intensity =
      ctx.samples && ctx.sampleRate
        ? measureLocalIntensity(ctx.samples, ctx.sampleRate, ctx)
        : deferred.intensity;
    return { pitch, intensity, formants };
  }

  const worker = await measureViaWorker(wavPath, ctx);
  if (worker?.ok && (worker.pitch || worker.formants)) {
    return {
      pitch: worker.pitch || deferred.pitch,
      intensity: worker.intensity || deferred.intensity,
      formants: worker.formants || deferred.formants,
    };
  }
  if (worker && worker.ok === false) {
    lastWorkerFail = worker.reason;
  }

  // Publish hosts without Python: honest local_dsp (never labeled as Praat)
  if (ctx.samples && ctx.sampleRate) {
    return {
      pitch: measureLocalPitch(ctx.samples, ctx.sampleRate, ctx),
      intensity: measureLocalIntensity(ctx.samples, ctx.sampleRate, ctx),
      formants: {
        status: "deferred",
        reason:
          lastWorkerFail ||
          "Praat/Parselmouth 없음 — 모음 F1·F2 미측정 (local_dsp는 F0·세기만). deferred=미완료",
        vowels: [],
        engine: null,
      },
    };
  }

  if (lastWorkerFail) {
    deferred.formants.reason = lastWorkerFail;
    deferred.pitch.reason = lastWorkerFail;
  }
  return deferred;
}

function measureStrength(samples, sampleRate, silence, ctx) {
  const targets =
    ctx.strengthTargets?.length >= 2
      ? ctx.strengthTargets.slice(0, 2)
      : pickStrengthTargets(ctx.transcript || "");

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
    if (!span || span.approximate || !(span.end > span.start)) {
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
 * Formant extraction via Praat CLI.
 */
async function measureFormantsPraatCli(wavPath, ctx) {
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
