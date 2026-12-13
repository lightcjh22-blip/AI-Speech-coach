import { GENERATION_PROMPT } from './impressionPrompts.js';
/**
 * GPT script generation — separate from coaching feedback.
 * Interview: AI Hub 71592 local search as hint; miss → GPT from hope-job + duties.
 * Field mode: staff scripts only (no AI Hub). Never invent user experience/numbers.
 * jobTitle is preserved on every issued script (never collapsed to 「기타」).
 */

import { scriptsFor, validateScriptCandidate, BANNED_PHRASES, isReferenceAnswer, normalizeGeneratedSpeech } from "./scripts.js";
import { attachPracticeGoal, questionsLookAlike } from "./practiceGoals.js";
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
    return (await generateFieldOrFallback(ctx)).map((it) =>
      attachPracticeGoal(stampJob(it, jobs), { lastGoalId: input.lastGoalId })
    );
  }

  return (await generateInterviewScripts(ctx)).map((it) =>
    attachPracticeGoal(stampJob(it, jobs), { lastGoalId: input.lastGoalId })
  );
}

async function generateFieldOrFallback(input) {
  if (!hasLlm()) {
    return annotateFallback(scriptsFor(input.situation, input.mode).slice(0, 3), "skipped_field").map((it) =>
      attachPracticeGoal(it, { lastGoalId: input.lastGoalId })
    );
  }
  try {
    const items = await liveGenerate({ ...input, aihubSummary: null, aihubCase: null });
    const out = filterValid(items, input);
    if (out.length) {
      return out.map((it) =>
        attachPracticeGoal({ ...it, ...provenanceNoHit("skipped_field", "gpt") }, { lastGoalId: input.lastGoalId })
      );
    }
    return annotateFallback(scriptsFor(input.situation, input.mode).slice(0, 3), "gpt_empty").map((it) =>
      attachPracticeGoal(it, { lastGoalId: input.lastGoalId })
    );
  } catch (err) {
    console.warn("[scriptGen] live failed", err.message || err);
    return annotateFallback(scriptsFor(input.situation, input.mode).slice(0, 3), "gpt_error").map((it) =>
      attachPracticeGoal(it, { lastGoalId: input.lastGoalId })
    );
  }
}

async function generateInterviewScripts(input) {
  const excludeIds = (input.recent || [])
    .map((r) => r.searchSource?.caseId || r.aihubCaseId)
    .filter(Boolean);

  const recentQuestions = (input.recent || []).map((r) => r.question).filter(Boolean);
  const hintType = recentQuestions.length
    ? classifyQuestionType(recentQuestions[0])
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
    ).map((it) => attachPracticeGoal(it, { lastGoalId: input.lastGoalId }));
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
      })).map((it) => attachPracticeGoal(it, { lastGoalId: input.lastGoalId }));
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
    if (v.ok) return [attachPracticeGoal(local, { lastGoalId: input.lastGoalId })];
  }

  return annotateFallback(
    scriptsFor(input.situation, input.mode).slice(0, 3),
    primary ? "gpt_failed_local_invalid" : missReason || "no_match",
    { commonPractice: true, ...relevExtras }
  ).map((it) => attachPracticeGoal(it, { lastGoalId: input.lastGoalId }));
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
      recentQuestions: (input.recent || []).map((r) => r.question).filter(Boolean),
    });
    if (v.ok) out.push(item);
  }
  return out;
}

async function liveGenerate(input) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const recentJson = JSON.stringify(
    (input.recent || []).filter(r=>!isReferenceAnswer(r.answer)).map((r) => ({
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

  const system = GENERATION_PROMPT + "\n" + `당신은 한국어 실무 스피치 연습 대본 작가입니다.
규칙:
- JSON만 출력.
- 한 호흡에 읽을 1~2문장, 초보자가 소리 내어 읽기 편한 길이.
- 금지: ${BANNED_PHRASES.join(" / ")}
- 사용자가 입력한 희망 직무와 실제 업무 맥락을 반영하세요.
- 추상적인 표현을 반복하지 말고, 행동 순서와 구체적인 대응 방법을 넣으세요.
- 실제 면접에서 말할 수 있는 자연스러운 한국어 구어체와 정중한 문체를 쓰세요.
- 면접 답변은 면접관에게 자신의 업무 방식을 설명하는 말입니다. 고객에게 직접 하는 안내 대사와 섞지 마세요.
- 조사와 서술어의 호응을 검토하세요. '고객님께 수리 요청 내용을 자세히 들어드리겠습니다' 대신 '고객님이 요청하신 수리 내용을 자세히 듣고, 제품 상태를 확인하겠습니다'처럼 쓰세요. 고객의 말씀을 듣는 행동에 불필요한 '드리다'를 덧붙이지 마세요.
- 출력 전에 질문에 대한 답인지, 실제로 소리 내어 말할 때 자연스러운지, 직무에 맞는 행동인지 검토한 최종 문장만 반환하세요.
- 사용자에게 없는 경력·수치·성과·근무 경험을 만들지 마세요.
- 매장 정책이나 권한을 모르는 상태에서 무료 증정, 환불, 보상을 확정적으로 약속하지 마세요.
- 모든 답변을 같은 구조로 기계적으로 만들지 마세요.
- 한 대본에 여러 훈련 목표를 한꺼번에 담지 마세요.
- 희망 직무「${hopeJob}」의 구체적 업무와 대응 행동이 질문·답변에 드러나야 합니다. 직업 이름만 바꾼 공통 문장은 금지.
- 직무명을 「기타」로 바꾸지 마세요.
- AI Hub 요약이 있어도 사례 지원자의 이력·성과를 사용자 것으로 옮기지 마세요. 질문 의도와 답변 전개(구조)만 참고하세요.
- 후보마다 서로 다른 업무 사건, 전달 대상, 해결 방법을 고르세요. 최근 대본의 질문이나 답변을 표현만 바꿔 반복하지 마세요.
- 집중 포인트는 말하기 기술입니다. 이전 연습의 문구나 답변을 새 대본에 복사하지 마세요. 표시용 V와 강조 기호는 쓰지 마세요.
- 면접이면 question=면접관 질문, answer=지원자 답변(자유답변 모드면 answer는 빈 문자열).
- 현장이면 question=고객 말, answer=직원 대사.
- 대본 문자열에 / 같은 연습 표시를 넣지 마세요.
- 별표, **굵게**, 밑줄 등 마크다운 표시를 넣지 마세요. 강조할 단어의 표시는 앱이 별도로 처리합니다.
스키마: {"items":[{"question":string,"answer":string,"hypothetical":boolean}]}`;

  const user = `상황=${input.situation} 모드=${input.mode} 희망직무=${hopeJob} 목표=${input.goal || ""}
${dutiesNote}
집중 포인트=${input.focus || ""}
${input.pauseKind==="sentence"?"두 문장으로 나누고 문장 사이에 내용 전환을 둡니다.":input.pauseKind==="clause"?"한 문장 안에 두 가지 동작을 쉼표로 구분합니다.":""}
${experienceNote}
${aihubBlock}
최근 대본(중복 피하기): ${recentJson || "[]"}
후보수 2~3개.`;

  const res = await fetch(OPENAI_CHAT_URL, {
    signal: AbortSignal.timeout(20000),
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
    question: normalizeGeneratedSpeech(it.question),
    answer: input.mode === "free" ? "" : normalizeGeneratedSpeech(it.answer),
    role,
    source: usedCase ? "aihub" : "gpt",
    hypothetical: Boolean(it.hypothetical) || !input.experience?.trim(),
    corpus: usedCase ? AIHUB_CORPUS_ID : undefined,
    aihubCaseId: usedCase ? input.aihubCase.id : undefined,
  }));
}
