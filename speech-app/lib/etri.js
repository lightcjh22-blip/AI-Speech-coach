/**
 * ETRI WiseASR_PronunciationKor — scripted reading only.
 * Stub/hold when ETRI_* credentials missing. Never invent phone-level scores.
 * Env: ETRI_API_KEY, ETRI_API_URL (optional override). Do not log keys or audio.
 */

import fs from "node:fs/promises";

export function hasEtri() {
  return Boolean(process.env.ETRI_API_KEY?.trim());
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

  // Free-answer: never call ETRI
  if (mode === "free" || mode === "내 말로 답하기" || mode === "내말로") {
    return {
      status: "skipped",
      reason: "자유답변 — ETRI 낭독 평가 대상 아님",
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
    };
  }

  if (!hasEtri()) {
    return {
      status: "held",
      reason: "ETRI_API_KEY 미설정 — 발음평가 보조 축 보류",
      takeId,
      script,
      provider: "etri",
      scale: null,
      rawScore: null,
    };
  }

  const apiKey = process.env.ETRI_API_KEY.trim();
  const apiUrl =
    process.env.ETRI_API_URL?.trim() ||
    "https://aiopen.etri.re.kr:8000/WiseASR/PronunciationKor";

  try {
    const audioBuf = await fs.readFile(input.wavPath);
    const audioBase64 = audioBuf.toString("base64");

    // Payload shape follows public ETRI Open API patterns; confirm with live docs before production.
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        argument: {
          language_code: "korean",
          script,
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
      };
    }

    const data = await res.json();
    // Persist source fields only — do not invent phoneme errors or composite clarity.
    return {
      status: "valid",
      reason: null,
      takeId,
      script,
      provider: "etri",
      scale: "vendor_raw",
      rawScore: data?.return_object?.score ?? data?.score ?? null,
      returnObject: data?.return_object ?? null,
      resultCode: data?.result ?? data?.result_code ?? null,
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
    };
  }
}
