/**
 * ETRI WiseASR_PronunciationKor — scripted reading only.
 * Credentials: ETRI_ACCESS_KEY (env only; never hardcode). Alias: ETRI_API_KEY.
 *
 * Official gateway (confirmed 2026-12): cleartext HTTP on epretx —
 *   http://epretx.etri.re.kr:8000/api/WiseASR_PronunciationKor
 * Legacy aiopen.etri.re.kr:8000 is offline. No public HTTPS API path found.
 * Arbitrary http:// URLs stay blocked unless ETRI_ALLOW_INSECURE=1.
 *
 * Audio: raw PCM 16 kHz / 16-bit LE / mono, Base64 (WAV header stripped).
 * Free-answer modes never call ETRI. Do not log keys or audio.
 */

import fs from "node:fs/promises";
import { pronunciationFailureCode } from './pronunciationStatus.js';
export function etriEnabled() { return process.env.ETRI_ENABLED === 'true'; }
export function suspendedEtri() { return {status:'skipped', reasonCode:'disabled_by_configuration', reason:'ETRI 보류 · 전사와 음향 근거로 분석', rawScore:null}; }

// Empty audio checks the gateway only. It is never a pronunciation evaluation.
export async function probePronunciationAccess() {
  if (!etriEnabled()) return {code:'disabled'};
  if (!hasEtri()) return {code:'missing_key'};
  const url = etriApiUrl();
  if (!etriUrlAllowed(url).ok) return {code:'connection'};
  try {
    const response = await fetch(url, {method:'POST', headers:{Authorization:etriAccessKey(),'Content-Type':'application/json; charset=UTF-8'},
      body:JSON.stringify({argument:{language_code:'korean',script:'',audio:''}}),signal:AbortSignal.timeout(10000)});
    const detail = await response.text();
    if (!response.ok) return {code:pronunciationFailureCode({reason:`ETRI HTTP ${response.status}`,detail})};
    return {code:'not_rejected'};
  } catch (err) { return {code:/timeout/i.test(String(err.name))?'timeout':'connection'}; }
}

/** Current official Korean pronunciation endpoint (epretx catalog). */
export const OFFICIAL_ETRI_API_URL =
  "http://epretx.etri.re.kr:8000/api/WiseASR_PronunciationKor";

/** Hosts allowed over cleartext HTTP without ETRI_ALLOW_INSECURE. */
const OFFICIAL_HTTP_HOSTS = new Set(["epretx.etri.re.kr"]);

/**
 * Prefer ETRI_ACCESS_KEY (official). Accept ETRI_API_KEY as legacy alias.
 * @returns {string}
 */
export function etriAccessKey() {
  return (
    process.env.ETRI_ACCESS_KEY?.trim() ||
    process.env.ETRI_API_KEY?.trim() ||
    ""
  );
}

export function hasEtri() {
  return Boolean(etriAccessKey());
}

/**
 * Resolve API URL: env override, else official epretx HTTP when a key is set.
 * Mis-bound epretx base URLs are normalized to the official PronunciationKor path.
 */
export function etriApiUrl() {
  const fromEnv = process.env.ETRI_API_URL?.trim() || "";
  if (!fromEnv) return hasEtri() ? OFFICIAL_ETRI_API_URL : "";
  try {
    const u = new URL(fromEnv);
    if (u.hostname.toLowerCase() === "epretx.etri.re.kr") {
      return OFFICIAL_ETRI_API_URL;
    }
  } catch {
    /* keep as-is; etriUrlAllowed will reject */
  }
  return fromEnv;
}

/** @deprecated alias — empty string no longer used; tests check official allowlist */
export const DEFAULT_ETRI_API_URL = OFFICIAL_ETRI_API_URL;

/**
 * @param {string} url
 * @returns {{ ok: boolean, reason?: string }}
 */
export function etriUrlAllowed(url) {
  const u = String(url || "").trim();
  if (!u) return { ok: false, reason: "ETRI_API_URL 미설정 — 발음평가 보류" };
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    return { ok: false, reason: "ETRI_API_URL 형식 오류" };
  }
  if (parsed.protocol === "https:") return { ok: true };
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    if (OFFICIAL_HTTP_HOSTS.has(host)) return { ok: true };
    if (process.env.ETRI_ALLOW_INSECURE?.trim() === "1") return { ok: true };
    return {
      ok: false,
      reason: "ETRI URL이 비공식 HTTP — HTTPS 또는 공식 epretx 주소 필요",
    };
  }
  return { ok: false, reason: "ETRI_API_URL 형식 오류" };
}

/**
 * Strip RIFF/WAV header → raw PCM payload ETRI expects.
 * @param {Buffer} buf
 * @returns {Buffer}
 */
export function wavToRawPcm(buf) {
  if (!buf || buf.length < 44) return buf || Buffer.alloc(0);
  if (buf.toString("ascii", 0, 4) !== "RIFF") return buf;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "data") {
      return buf.subarray(start, Math.min(buf.length, start + size));
    }
    offset = start + size + (size % 2);
  }
  // Fallback: classic 44-byte header
  return buf.subarray(44);
}

function isFreeMode(mode) {
  return mode === "free" || mode === "내 말로 답하기" || mode === "내말로";
}

/**
 * @param {{
 *   wavPath: string,
 *   script: string,
 *   takeId: string,
 *   mode: string
 * }} input
 */
export async function evaluatePronunciation(input) {
  const { mode, script, takeId } = input;

  if (isFreeMode(mode)) {
    return {
      status: "skipped",
      reason: "자유답변 — ETRI 낭독 평가 대상 아님",
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
      apiUrl: null,
    };
  }

  if (!hasEtri()) {
    return {
      status: "held",
      reason: "발음평가 보류 — 접속 키 없음",
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
      apiUrl: null,
    };
  }

  const accessKey = etriAccessKey();
  const apiUrl = etriApiUrl();
  const urlOk = etriUrlAllowed(apiUrl);
  if (!urlOk.ok) {
    return {
      status: "held",
      reason: `발음평가 보류 — ${urlOk.reason}`,
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
      apiUrl: null,
    };
  }

  try {
    const wavBuf = await fs.readFile(input.wavPath);
    const pcm = wavToRawPcm(wavBuf);
    if (!pcm.length) {
      return {
        status: "held",
        reason: "발음평가 보류 — PCM 오디오 비어 있음",
        takeId,
        script,
        provider: "etri",
        scale: null,
        rawScore: null,
        apiUrl,
      };
    }

    const audioBase64 = pcm.toString("base64");
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: accessKey,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        argument: {
          language_code: "korean",
          script: String(script || ""),
          audio: audioBase64,
        },
      }),
      signal: AbortSignal.timeout(Number(process.env.ETRI_TIMEOUT_MS) || 20000),
    });

    if (!res.ok) {
      const body = await res.text();
      return {
        status: "held",
        reason: `발음평가 보류 — ETRI HTTP ${res.status}`,
        takeId,
        script,
        provider: "etri",
        detail: body.slice(0, 200),
        scale: null,
        rawScore: null,
        apiUrl,
      };
    }

    const data = await res.json();
    // Persist vendor fields only — do not invent phoneme errors or composite clarity.
    const scoreValue = data?.return_object?.score ?? data?.score ?? null;
    const rawScore = typeof scoreValue === 'number' || (typeof scoreValue === 'string' && scoreValue.trim()) ? Number(scoreValue) : null;
    if (!Number.isFinite(rawScore) || rawScore < 1 || rawScore > 5) {
      return {
        status: "held",
        reason: "발음평가 보류 — 점수 없음",
        takeId,
        script,
        provider: "etri",
        returnObject: data?.return_object ?? null,
        resultCode: data?.result ?? data?.result_code ?? null,
        scale: null,
        rawScore: null,
        apiUrl,
      };
    }
    return {
      status: "valid",
      reason: null,
      takeId,
      script,
      provider: "etri",
      scale: "vendor_raw_1_to_5",
      rawScore,
      returnObject: data?.return_object ?? null,
      resultCode: data?.result ?? data?.result_code ?? null,
      apiUrl,
    };
  } catch (err) {
    return {
      status: "held",
        reason: `발음평가 보류 — ${err.message || err}`,
        failureCode: /timeout|timed out/i.test(String(err.name) + ' ' + String(err.message)) ? 'timeout' : 'connection',
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
      apiUrl,
    };
  }
}
