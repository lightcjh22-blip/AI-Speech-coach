/**
 * Situation / mode script pools + reviewed fallbacks (spec §2 table).
 * Situations: 면접 | 현장. Interview modes: read | free.
 */

import { questionsLookAlike } from "./practiceGoals.js";

/** Generated speech is plain text; emphasis belongs to verified practice targets. */
export function normalizeGeneratedSpeech(value) {
  return String(value || '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').trim();
}

/** Banned meta lines that must never enter queue (generation or fallback). */
export const BANNED_PHRASES = [
  "오늘 말씀은 다른 상황으로 이어서 드리겠습니다",
  "필요한 말은 뒤에서 붙일게요",
  "몇 번째 예시로 다시 해볼게요",
];

/**
 * @typedef {{
 *   id: string,
 *   situation: "면접"|"현장",
 *   mode: "read"|"free"|"field",
 *   question: string,
 *   answer: string,
 *   role: string,
 *   source: "fallback"|"gpt"|"aihub",
 *   hypothetical?: boolean
 * }} ScriptItem
 */

/** Spec table + extra reviewed fallbacks (question + applicant/staff answer pairs). */
export const FALLBACK_SCRIPTS = {
  면접_read: [
    {
      id: "iv_read_delay",
      situation: "면접",
      mode: "read",
      question: "주문이 늦어져 고객이 항의하면 어떻게 대응하시겠어요?",
      answer:
        "먼저 주문 내역을 확인하겠습니다. 언제 받을 수 있는지 확인한 뒤, 기다리기 어려운 고객님께는 다른 방법도 안내하겠습니다.",
      role: "지원자",
      source: "fallback",
    },
    {
      id: "iv_read_team",
      situation: "면접",
      mode: "read",
      question: "팀에서 의견이 갈릴 때 어떻게 조율하나요?",
      answer:
        "먼저 각자의 목표를 짧게 확인합니다. 공통으로 지켜야 할 기준을 정한 뒤, 그 기준으로 선택지를 좁히겠습니다.",
      role: "지원자",
      source: "fallback",
    },
    {
      id: "iv_read_strength",
      situation: "면접",
      mode: "read",
      question: "본인의 강점을 한 가지 사례로 말해 주세요.",
      answer:
        "급한 문의가 겹쳤을 때 우선순위를 먼저 밝히고, 기다리는 고객께는 예상 시각을 바로 안내했습니다.",
      role: "지원자",
      source: "fallback",
    },
  ],
  면접_free: [
    {
      id: "iv_free_delay",
      situation: "면접",
      mode: "free",
      question: "주문이 늦어져 고객이 항의하면 어떻게 대응하시겠어요?",
      answer: "",
      role: "지원자",
      source: "fallback",
    },
    {
      id: "iv_free_conflict",
      situation: "면접",
      mode: "free",
      question: "동료와 업무 방식이 다를 때 어떻게 맞춰 가나요?",
      answer: "",
      role: "지원자",
      source: "fallback",
    },
    {
      id: "iv_free_fail",
      situation: "면접",
      mode: "free",
      question: "최근에 실수했던 일과 그다음 행동을 말해 주세요.",
      answer: "",
      role: "지원자",
      source: "fallback",
    },
  ],
  현장: [
    {
      id: "field_order",
      situation: "현장",
      mode: "field",
      question: "주문한 게 아직 안 왔는데요",
      answer: "기다리셨죠. 주문 번호 알려 주시면 어디까지 왔는지 확인해 드릴게요.",
      role: "직원",
      source: "fallback",
    },
    {
      id: "field_reserve",
      situation: "현장",
      mode: "field",
      question: "예약 시간을 변경하고 싶은데요.",
      answer: "네, 예약과 변경 내용을 확인하겠습니다. 원하시는 시간 말씀해 주세요.",
      role: "직원",
      source: "fallback",
    },
    {
      id: "field_refund",
      situation: "현장",
      mode: "field",
      question: "받으신 상품이 달라서 교환하고 싶어요.",
      answer: "불편을 드려 죄송합니다. 주문 번호 확인 후 교환 절차를 바로 안내해 드릴게요.",
      role: "직원",
      source: "fallback",
    },
  ],
};

/**
 * Strength drill: two contrast words in one file (예약 / 변경).
 */
export const STRENGTH_DRILL = {
  id: "drill_strength_reserve_change",
  situation: "현장",
  mode: "field",
  question: "강약 연습 — 두 단어를 한 녹음에",
  answer: "예약 변경",
  role: "직원",
  source: "fallback",
  strengthTargets: ["예약", "변경"],
};

/**
 * Consonant contrast readings (ㄷ·ㄸ·ㅌ) — one sentence per take, ETRI scripted only.
 * UI must show sentence-level ETRI score only; never invent per-phoneme results.
 */
export const CONSONANT_DRILLS = [
  {
    id: "drill_consonant_dal",
    situation: "면접",
    mode: "read",
    question: "자음 대조 — 목표 자음 「ㄷ」",
    answer: "첫 단어는 달입니다",
    role: "지원자",
    source: "fallback",
    targetConsonant: "ㄷ",
    drillType: "consonant_contrast",
  },
  {
    id: "drill_consonant_ttal",
    situation: "면접",
    mode: "read",
    question: "자음 대조 — 목표 자음 「ㄸ」",
    answer: "첫 단어는 딸입니다",
    role: "지원자",
    source: "fallback",
    targetConsonant: "ㄸ",
    drillType: "consonant_contrast",
  },
  {
    id: "drill_consonant_tal",
    situation: "면접",
    mode: "read",
    question: "자음 대조 — 목표 자음 「ㅌ」",
    answer: "첫 단어는 탈입니다",
    role: "지원자",
    source: "fallback",
    targetConsonant: "ㅌ",
    drillType: "consonant_contrast",
  },
];

/**
 * @param {"면접"|"현장"} situation
 * @param {"read"|"free"|"field"} mode
 * @returns {ScriptItem[]}
 */
export function poolKey(situation, mode) {
  if (situation === "현장") return "현장";
  if (mode === "free") return "면접_free";
  return "면접_read";
}

/**
 * @param {"면접"|"현장"} situation
 * @param {"read"|"free"|"field"|string} mode
 */
export function scriptsFor(situation, mode = "read") {
  const key = poolKey(situation === "현장" ? "현장" : "면접", mode === "free" ? "free" : situation === "현장" ? "field" : "read");
  return (FALLBACK_SCRIPTS[key] || FALLBACK_SCRIPTS.면접_read).map((s) => ({ ...s }));
}

/**
 * @param {ScriptItem} item
 */
export function speakingText(item) {
  if (!item) return "";
  if (item.mode === "free") return "";
  return item.answer || "";
}

/**
 * Display prompt for the learner.
 * @param {ScriptItem} item
 */
export function promptForUi(item) {
  if (!item) return { title: "", body: "", speaking: "" };
  const jobNote = item.jobTitle
    ? item.commonPractice || item.practiceLabel === "공통 연습"
      ? `공통 연습 · 희망 직무 「${item.jobTitle}」`
      : `희망 직무 「${item.jobTitle}」`
    : item.practiceLabel || "";
  if (item.situation === "현장") {
    return {
      title: "고객 응대",
      body: `고객: 「${item.question}」`,
      speaking: item.answer,
      role: item.role,
      jobNote,
    };
  }
  if (item.mode === "free") {
    return {
      title: "면접관 질문 — 내 말로 답하기",
      body: item.question,
      speaking: "",
      role: item.role,
      jobNote,
    };
  }
  return {
    title: "면접관 질문 — 예시 답변 읽기",
    body: item.question,
    speaking: item.answer,
    role: item.role,
    jobNote,
  };
}

/**
 * Reject empty / banned / role-mismatched candidates.
 * @param {Partial<ScriptItem>} item
 * @param {{ situation: string, mode: string, recentAnswers?: string[] }} ctx
 */
export function validateScriptCandidate(item, ctx) {
  const reasons = [];
  if (!item?.question?.trim()) reasons.push("empty_question");
  const needsAnswer = ctx.mode !== "free";
  if (needsAnswer && !item?.answer?.trim()) reasons.push("empty_answer");

  const blob = `${item?.question || ""} ${item?.answer || ""}`;
  if (/\*\*|__/.test(blob)) reasons.push("markdown_in_speech");
  // Reject the reported malformed request/listening construction; do not rewrite user speech.
  if (/고객님께\s+(?:수리\s+)?요청\s*내용을\s+(?:자세히\s+)?들어드리/.test(blob)) {
    reasons.push("unnatural_listening_expression");
  }
  for (const ban of BANNED_PHRASES) {
    if (blob.includes(ban)) reasons.push("banned_phrase");
  }

  // One breath: 1–2 sentences for answers
  if (item?.answer) {
    const sentences = item.answer.split(/[.?!。？！]/).map((s) => s.trim()).filter(Boolean);
    if (sentences.length > 3) reasons.push("too_many_sentences");
  }

  const recent = ctx.recentAnswers || [];
  if (item?.answer && recent.some((r) => r && r === item.answer.trim())) {
    reasons.push("duplicate_recent");
  }
  if (String(item?.answer || "").includes("/") || String(item?.question || "").includes("/")) {
    reasons.push("practice_marker");
  }
  const recentQuestions = ctx.recentQuestions || [];
  if (
    item?.question &&
    recentQuestions.some((q) => questionsLookAlike(q, item.question))
  ) {
    reasons.push("duplicate_question");
  }

  if (ctx.situation === "현장" && item?.role && item.role !== "직원") {
    reasons.push("role_mismatch");
  }
  if (ctx.situation === "면접" && item?.role && item.role !== "지원자") {
    reasons.push("role_mismatch");
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Legacy string pool helper for older coach paths.
 * @param {string} situation
 */
export function scriptStringsFor(situation, mode = "read") {
  return scriptsFor(situation === "현장" ? "현장" : "면접", mode).map((s) =>
    s.mode === "free" ? s.question : s.answer
  );
}

export function pickScript(situation, mode = "read", index = 0) {
  const list = scriptsFor(situation, mode);
  return list[index % list.length];
}
