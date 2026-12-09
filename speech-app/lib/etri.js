/**
 * ETRI WiseASR_PronunciationKor — scripted reading only.
 * Credentials: ETRI_ACCESS_KEY (env only; never hardcode). Alias: ETRI_API_KEY.
 * URL: ETRI_API_URL required (https://). Cleartext http only if ETRI_ALLOW_INSECURE=1.
 * Audio: raw PCM 16 kHz / 16-bit LE / mono, Base64 (WAV header stripped).
 * Free-answer modes never call ETRI. Do not log keys or audio.
 */

import fs from "node:fs/promises";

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
 * ETRI endpoint — must be explicitly set. Cleartext http:// is refused unless
 * ETRI_ALLOW_INSECURE=1 (no insecure default URL).
 */
export function etriApiUrl() {
  return process.env.ETRI_API_URL?.trim() || "";
}

/** @deprecated kept for tests that check absence of insecure default */
export const DEFAULT_ETRI_API_URL = "";

export function etriUrlAllowed(url) {
  const u = String(url || "").trim();
  if (!u) return { ok: false, reason: "ETRI_API_URL 미설정 — 발음평가 보류" };
  if (u.startsWith("https://")) return { ok: true };
  if (u.startsWith("http://") && process.env.ETRI_ALLOW_INSECURE?.trim() === "1") {
    return { ok: true };
  }
  if (u.startsWith("http://")) {
    return {
      ok: false,
      reason: "ETRI URL이 HTTP — HTTPS URL 필요 (또는 ETRI_ALLOW_INSECURE=1)",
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
      reason: "ETRI_ACCESS_KEY 미설정 — 발음평가 보조 보류",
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
      reason: urlOk.reason,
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
        reason: "PCM 오디오 비어 있음",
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
        reason: `ETRI HTTP ${res.status}`,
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
    const rawScore = data?.return_object?.score ?? data?.score ?? null;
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
      reason: `ETRI 호출 실패/타임아웃: ${err.message || err}`,
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
      apiUrl,
    };
  }
}
