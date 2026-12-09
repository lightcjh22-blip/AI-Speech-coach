/**
 * GPT script generation — separate from coaching feedback.
 * Interview: AI Hub 71592 local search as hint; miss → GPT from hope-job + duties.
 * Field mode: staff scripts only (no AI Hub). Never invent user experience/numbers.
 * jobTitle is preserved on every issued script (never collapsed to 「기타」).
 */

import { scriptsFor, validateScriptCandidate, BANNED_PHRASES } from "./scripts.js";
import {
  searchInterviewCases,
  summarizeCaseForLlm,
  practiceAnswerFromCase,
  provenanceForCase,
  provenanceNoHit,
  classifyQuestionType,
  AIHUB_CORPUS_ID,
} from "./aihubInterview.js";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";

function hasLlm() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function jobFields(input) {
  const jobTitle = String(input.jobTitle || input.job || "").trim();
  return {
    jobId: input.jobId || null,
    jobTitle,
    job: jobTitle,
    jobSource: input.jobSource || (input.jobId === "custom" ? "custom" : input.jobId ? "preset" : "legacy"),
    jobDuties: input.jobDuties || null,
    occupationHint: input.occupationHint || (input.jobId && input.jobId !== "custom" ? input.jobId : null),
  };
}

function stampJob(item, jobs) {
  return {
    ...item,
    jobId: jobs.jobId,
    jobTitle: jobs.jobTitle,
    job: jobs.jobTitle,
    jobSource: jobs.jobSource,
    jobDuties: jobs.jobDuties,
  };
}

/**
 * @param {{
 *   situation: "면접"|"현장",
 *   mode: "read"|"free"|"field"|string,
 *   job?: string,
 *   jobId?: string,
 *   jobTitle?: string,
 *   jobDuties?: string,
 *   jobSource?: string,
 *   occupationHint?: string|null,
 *   goal?: string,
 *   experience?: string,
 *   focus?: string,
 *   recent?: object[]
 * }} input
 * @returns {Promise<object[]>}
 */
export async function generateScripts(input) {
  const mode = input.mode === "free" ? "free" : input.situation === "현장" ? "field" : "read";
  const jobs = jobFields(input);
  const ctx = { ...input, mode, ...jobs };

  if (input.situation === "현장" || mode === "field") {
    return (await generateFieldOrFallback(ctx)).map((it) => stampJob(it, jobs));
  }

  return (await generateInterviewScripts(ctx)).map((it) => stampJob(it, jobs));
}

async function generateFieldOrFallback(input) {
  if (!hasLlm()) {
    return annotateFallback(scriptsFor(input.situation, input.mode).slice(0, 3), "skipped_field");
  }
  try {
    const items = await liveGenerate({ ...input, aihubSummary: null, aihubCase: null });
    const out = filterValid(items, input);
    if (out.length) return out.map((it) => ({ ...it, ...provenanceNoHit("skipped_field", "gpt") }));
    return annotateFallback(scriptsFor(input.situation, input.mode).slice(0, 3), "gpt_empty");
  } catch (err) {
    console.warn("[scriptGen] live failed", err.message || err);
    return annotateFallback(scriptsFor(input.situation, input.mode).slice(0, 3), "gpt_error");
  }
}

async function generateInterviewScripts(input) {
  const excludeIds = (input.recent || [])
    .map((r) => r.searchSource?.caseId || r.aihubCaseId)
    .filter(Boolean);

  const recentQuestions = (input.recent || []).map((r) => r.question).filter(Boolean);
  const hintType = recentQuestions.length
    ? classifyQuestionType(recentQuestions[recentQuestions.length - 1])
    : null;

  let search;
  try {
    search = await searchInterviewCases({
      job: input.jobTitle || input.job,
      jobTitle: input.jobTitle || input.job,
      jobDuties: input.jobDuties,
      occupationHint: input.occupationHint,
      jobSource: input.jobSource,
      experience: input.experience,
      questionType: hintType,
      excludeIds,
      limit: 5,
    });
  } catch (err) {
    console.warn("[scriptGen] aihub search failed", err.message || err);
    search = { matches: [], reason: "search_error", status: "miss" };
  }

  const primary = search.status === "hit" ? search.matches?.[0] || null : null;
  const aihubSummary = primary ? summarizeCaseForLlm(primary) : null;
  const missReason = search.reason || (primary ? null : "no_match");

  const relevExtras = { relevanceEvidence: search.relevanceEvidence || search.relevanceNote || [] };

  if (!hasLlm()) {
    if (primary) {
      const local = buildLocalFromCase(primary, input, relevExtras);
      const v = validateScriptCandidate(local, {
        situation: input.situation,
        mode: input.mode,
        recentAnswers: (input.recent || []).map((r) => r.answer).filter(Boolean),
      });
      if (v.ok) {
        const more = (search.matches || []).slice(1, 3).map((c) => buildLocalFromCase(c, input, relevExtras));
        const items = [local, ...more].filter((it) => {
          const check = validateScriptCandidate(it, {
            situation: input.situation,
            mode: input.mode,
            recentAnswers: (input.recent || []).map((r) => r.answer).filter(Boolean),
          });
          return check.ok;
        });
        if (items.length) return items.slice(0, 3);
      }
    }
    // Miss / no GPT: reviewed fallbacks, marked common practice (not custom success)
    return annotateFallback(
      scriptsFor(input.situation, input.mode).slice(0, 3),
      missReason || "no_match",
      { commonPractice: true, ...relevExtras }
    );
  }

  try {
    const items = await liveGenerate({ ...input, aihubSummary, aihubCase: primary });
    const out = filterValid(items, input);
    if (out.length) {
      return out.map((it) => ({
        ...it,
        ...(primary
          ? provenanceForCase(primary, "gpt_with_aihub_case", relevExtras)
          : provenanceNoHit(missReason || "no_match", "gpt", relevExtras)),
        aihubCaseId: primary?.id || undefined,
        corpus: primary ? AIHUB_CORPUS_ID : undefined,
      }));
    }
  } catch (err) {
    console.warn("[scriptGen] live failed", err.message || err);
  }

  if (primary) {
    const local = buildLocalFromCase(primary, input, relevExtras);
    const v = validateScriptCandidate(local, {
      situation: input.situation,
      mode: input.mode,
      recentAnswers: (input.recent || []).map((r) => r.answer).filter(Boolean),
    });
    if (v.ok) return [local];
  }

  return annotateFallback(
    scriptsFor(input.situation, input.mode).slice(0, 3),
    primary ? "gpt_failed_local_invalid" : missReason || "no_match",
    { commonPractice: true, ...relevExtras }
  );
}

function buildLocalFromCase(c, input, extras = {}) {
  const prov = provenanceForCase(c, "aihub_local", extras);
  return {
    id: `aihub_${c.id}`,
    situation: "면접",
    mode: input.mode,
    question: String(c.question || "").trim(),
    answer: input.mode === "free" ? "" : practiceAnswerFromCase(c),
    role: "지원자",
    hypothetical: !input.experience?.trim(),
    aihubCaseId: c.id,
    corpus: AIHUB_CORPUS_ID,
    ...prov,
  };
}

function annotateFallback(items, reason, opts = {}) {
  return items.map((it) => ({
    ...it,
    ...provenanceNoHit(reason, "fallback", {
      relevanceEvidence: opts.relevanceEvidence || [],
    }),
    commonPractice: Boolean(opts.commonPractice),
    // UI can show 「공통 연습」 when custom generation failed
    practiceLabel: opts.commonPractice ? "공통 연습" : undefined,
  }));
}

function filterValid(items, input) {
  const out = [];
  for (const item of items) {
    const v = validateScriptCandidate(item, {
      situation: input.situation,
      mode: input.mode,
      recentAnswers: (input.recent || []).map((r) => r.answer).filter(Boolean),
    });
    if (v.ok) out.push(item);
  }
  return out;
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

  const hopeJob = input.jobTitle || input.job || "일반";
  const dutiesNote = input.jobDuties?.trim()
    ? `사용자가 설명한 업무: ${input.jobDuties.trim()}`
    : "세부 업무 설명 없음 — 희망 직무명만으로 구체적 업무·대응 행동을 질문/답에 넣을 것";

  const experienceNote = input.experience?.trim()
    ? `사용자 제공 경험(사실만 반영, 수치·성과 창작 금지): ${input.experience.trim()}`
    : "사용자 경험 없음 — 가정형 질문/예시임을 표시한 답변만 사용";

  const aihubBlock = input.aihubSummary
    ? `로컬 AI Hub 사례 참고(비식별 구조 요약, 원문 복붙·이력 전용 금지): ${JSON.stringify(input.aihubSummary)}`
    : "로컬 AI Hub 사례 없음(miss) — 희망 직무명과 업무 정보로 면접관 질문·지원자 예시 답변 생성. aihub:71592 출처 붙이지 말 것.";

  const system = `당신은 한국어 실무 스피치 연습 대본 작가입니다.
규칙:
- JSON만 출력.
- 한 호흡에 읽을 1~2문장, 구체적 행동.
- 금지: ${BANNED_PHRASES.join(" / ")}
- 사용자에게 없는 경력·수치·성과를 만들지 마세요.
- 희망 직무「${hopeJob}」의 구체적 업무와 대응 행동이 질문·답변에 드러나야 합니다. 직업 이름만 바꾼 공통 문장은 금지.
- 직무명을 「기타」로 바꾸지 마세요.
- AI Hub 요약이 있어도 사례 지원자의 이력·성과를 사용자 것으로 옮기지 마세요. 질문 의도와 답변 전개(구조)만 참고하세요.
- 면접이면 question=면접관 질문, answer=지원자 답변(자유답변 모드면 answer는 빈 문자열).
- 현장이면 question=고객 말, answer=직원 대사.
스키마: {"items":[{"question":string,"answer":string,"hypothetical":boolean}]}`;

  const user = `상황=${input.situation} 모드=${input.mode} 희망직무=${hopeJob} 목표=${input.goal || ""}
${dutiesNote}
집중 포인트=${input.focus || ""}
${experienceNote}
${aihubBlock}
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
  const usedCase = Boolean(input.aihubCase);

  return items.slice(0, 3).map((it, i) => ({
    id: usedCase ? `aihub_gpt_${input.aihubCase.id}_${i}` : `gpt_${Date.now()}_${i}`,
    situation: input.situation,
    mode: input.mode,
    question: String(it.question || "").trim(),
    answer: input.mode === "free" ? "" : String(it.answer || "").trim(),
    role,
    source: usedCase ? "aihub" : "gpt",
    hypothetical: Boolean(it.hypothetical) || !input.experience?.trim(),
    corpus: usedCase ? AIHUB_CORPUS_ID : undefined,
    aihubCaseId: usedCase ? input.aihubCase.id : undefined,
  }));
}
