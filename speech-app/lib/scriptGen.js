/**
 * GPT script generation — separate from coaching feedback.
 * Interview: split interviewer question vs applicant answer.
 * Never invent user experience/numbers. Fallback to reviewed pool when no key / failure.
 */

import { scriptsFor, validateScriptCandidate, BANNED_PHRASES } from "./scripts.js";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";

function hasLlm() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/**
 * @param {{
 *   situation: "면접"|"현장",
 *   mode: "read"|"free"|"field"|string,
 *   job?: string,
 *   goal?: string,
 *   experience?: string,
 *   focus?: string,
 *   recent?: object[]
 * }} input
 * @returns {Promise<object[]>}
 */
export async function generateScripts(input) {
  const mode = input.mode === "free" ? "free" : input.situation === "현장" ? "field" : "read";
  if (!hasLlm()) {
    return scriptsFor(input.situation, mode).slice(0, 3);
  }

  try {
    const items = await liveGenerate({ ...input, mode });
    const out = [];
    for (const item of items) {
      const v = validateScriptCandidate(item, {
        situation: input.situation,
        mode,
        recentAnswers: (input.recent || []).map((r) => r.answer).filter(Boolean),
      });
      if (v.ok) out.push(item);
    }
    return out.length ? out : scriptsFor(input.situation, mode).slice(0, 3);
  } catch (err) {
    console.warn("[scriptGen] live failed", err.message || err);
    return scriptsFor(input.situation, mode).slice(0, 3);
  }
}

async function liveGenerate(input) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const recentJson = JSON.stringify(
    (input.recent || []).map((r) => ({
      question: r.question,
      answer: r.answer,
    })),
    null,
    0
  ).slice(0, 2000);

  const experienceNote = input.experience?.trim()
    ? `사용자 제공 경험(사실만 반영, 수치·성과 창작 금지): ${input.experience.trim()}`
    : "사용자 경험 없음 — 가정형 질문/예시임을 표시한 답변만 사용";

  const system = `당신은 한국어 실무 스피치 연습 대본 작가입니다.
규칙:
- JSON만 출력.
- 한 호흡에 읽을 1~2문장, 구체적 행동.
- 금지: ${BANNED_PHRASES.join(" / ")}
- 사용자에게 없는 경력·수치·성과를 만들지 마세요.
- 면접이면 question=면접관 질문, answer=지원자 답변(자유답변 모드면 answer는 빈 문자열).
- 현장이면 question=고객 말, answer=직원 대사.
스키마: {"items":[{"question":string,"answer":string,"hypothetical":boolean}]}`;

  const user = `상황=${input.situation} 모드=${input.mode} 직군=${input.job || "일반"} 목표=${input.goal || ""}
집중 포인트=${input.focus || ""}
${experienceNote}
최근 대본(중복 피하기): ${recentJson || "[]"}
후보수 2~3개.`;

  const res = await fetch(OPENAI_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.6,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`scriptGen ${res.status}`);
  }

  const data = await res.json();
  const parsed = JSON.parse(data.choices?.[0]?.message?.content || "{}");
  const items = Array.isArray(parsed.items) ? parsed.items : [];
  const role = input.situation === "현장" ? "직원" : "지원자";

  return items.slice(0, 3).map((it, i) => ({
    id: `gpt_${Date.now()}_${i}`,
    situation: input.situation,
    mode: input.mode,
    question: String(it.question || "").trim(),
    answer: input.mode === "free" ? "" : String(it.answer || "").trim(),
    role,
    source: "gpt",
    hypothetical: Boolean(it.hypothetical) || !input.experience?.trim(),
  }));
}
