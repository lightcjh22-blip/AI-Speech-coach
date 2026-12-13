import {createHash} from 'node:crypto';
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
    ...[
      ["checklist","반복 작업에서 실수를 어떻게 줄일 건가요?","빠지기 쉬운 항목을 목록으로 만들고, 마칠 때마다 하나씩 대조하겠습니다."],
      ["request","지시가 모호할 때 어떻게 하시겠어요?","제가 이해한 내용을 짧게 말씀드리고, 필요한 결과물이 무엇인지 여쭤보겠습니다."],
      ["deadline","일정이 갑자기 바뀌면 어떻게 하시겠어요?","변경된 마감일을 달력에 반영하고, 관련된 분들께 새 일정을 공유하겠습니다."],
      ["meeting","회의를 어떻게 준비하시겠어요?","결정할 사안을 먼저 정리하고, 필요한 자료만 골라 미리 보내겠습니다."],
      ["note","좋은 업무 기록의 기준은 무엇인가요?","누가 읽어도 다음 할 일을 알 수 있어야 합니다. 그래서 담당자와 기한을 함께 적겠습니다."],
      ["learn","업무를 배우면서 생긴 질문은 어떻게 해결할 건가요?","먼저 지침에서 관련 내용을 찾아보겠습니다. 그래도 모르는 부분은 예를 들어 질문하겠습니다."],
      ["priorities","마감이 겹치면 어떤 일부터 하시겠어요?","다음 작업에 영향을 주는 일부터 정리하고, 늦어질 일정은 팀에 미리 알리겠습니다."],
      ["training","새로 온 동료에게 업무를 어떻게 알려 주시겠어요?","제가 먼저 한 번 보여 드리겠습니다. 그다음에는 동료가 직접 해 보도록 돕겠습니다."],
      ["error","자료에서 숫자가 맞지 않으면 어떻게 하시겠어요?","원본과 입력 기록을 대조하고, 차이가 난 항목부터 다시 계산하겠습니다."],
      ["handover","교대할 때 꼭 남길 내용은 무엇인가요?","처리 중인 일과 남은 기한을 기록하겠습니다. 특히 답변을 기다리는 분의 요청은 따로 표시하겠습니다."],
      ["suggest","반복되는 업무를 어떻게 개선하시겠어요?","시간이 오래 걸리는 단계를 찾고, 한 단계씩 줄여 효과를 비교하겠습니다."],
      ["explain","복잡한 절차를 처음 듣는 분께 어떻게 설명하나요?","먼저 전체 순서를 간단히 소개하겠습니다. 각 단계는 실제 예를 들어 설명하겠습니다."],
    ].map(([id,question,answer])=>({id:'iv_read_'+id,question,answer,situation:'면접',mode:'read',role:'지원자',source:'fallback'})),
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
    ...['마감이 겹치면 어떤 일부터 하시겠어요?','새 동료에게 업무를 어떻게 알려 주시겠어요?','숫자가 맞지 않는 자료를 받으면 어떻게 하시겠어요?','교대할 때 꼭 남길 내용은 무엇인가요?','반복되는 업무를 어떻게 개선하시겠어요?','복잡한 절차를 쉽게 설명하는 방법은 무엇인가요?']
      .map((question,i)=>({id:'iv_free_extra_'+i,question,answer:'',situation:'면접',mode:'free',role:'지원자',source:'fallback'})),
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
    ...[
      ["pickup","물건을 어디서 찾으면 되나요?","접수 번호를 보여 주시면, 수령하실 장소를 안내해 드릴게요."],
      ["directions","회의실까지 가는 길을 알려 주시겠어요?","복도 끝까지 걸어가신 다음, 오른쪽의 파란색 표지판을 따라가세요."],
      ["size","조금 더 큰 사이즈도 있나요?","원하시는 사이즈를 알려 주시면, 매장에 남은 수량을 확인해 드릴게요."],
      ["delivery","배송지를 바꿀 수 있을까요?","현재 배송 단계를 확인하고, 주소를 바꿀 수 있는지 알아보겠습니다."],
      ["arrival","신청한 책은 언제 들어오나요?","도서 제목을 말씀해 주시면, 입고 예정일을 조회해 드릴게요."],
      ["form","신청서를 처음 써 보는데 도와주실 수 있을까요?","네, 별표가 있는 칸부터 작성해 주세요. 나머지는 같이 살펴볼게요."],
      ["seats","조용한 자리가 있을까요?","안쪽에 빈자리가 있는지 확인해 볼게요. 잠시 여기서 기다려 주세요."],
      ["hours","오늘 몇 시까지 이용할 수 있을까요?","원하시는 서비스를 말씀해 주시면, 오늘 이용 가능한 시간을 확인해 드릴게요."],
      ["lost","여기서 지갑을 잃어버린 것 같아요.","많이 놀라셨겠어요. 마지막으로 보신 위치를 알려 주시면 분실물 접수 내역부터 살펴볼게요."],
      ["access","계단을 이용하기 어려운데 다른 길이 있나요?","네, 엘리베이터가 있는 쪽으로 안내해 드릴게요. 천천히 따라오세요."],
      ["receipt","영수증을 한 번 더 받을 수 있을까요?","결제하신 시간을 알려 주시면, 거래 내역을 찾아 재발급 방법을 안내해 드릴게요."],
      ["queue","제 순서가 얼마나 남았나요?","대기 번호를 먼저 확인하겠습니다. 앞에 몇 분이 계신지 바로 알려 드릴게요."],
      ["options","두 가지 중에서 어떤 걸 고르면 될까요?","어떤 점을 가장 중요하게 생각하시는지 말씀해 주시면, 그 기준으로 차이를 설명해 드릴게요."],
    ].map(([id,question,answer])=>({id:'field_'+id,question,answer,situation:'현장',mode:'field',role:'직원',source:'fallback'})),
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
 * Consonant contrast readings (ㄷ·ㄸ·ㅌ) — one sentence per take.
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
// Digests of the four annotation-only examples in docs/ANALYSIS_CRITERIA.md.
const referenceOnly = new Set([
  "81669961b544b95db33929643e0e03ceb85c31a48038a4172d0e32ae872eb2f8",
  "0cfbc5859981ce21e33135d42993dcf1a9e864b8bf1b4a9ae08057e7b682f813",
  "5aaeb7bdd6397fc4f84ccdbd5130bba03fb757a00b58b370982636eb8ee9a602",
  "46c98de83bc90d870f2943ca30570deac94ca36e1f403b79c1ef2ce55251ad7d"
]);
const compact = value => String(value || '').normalize('NFC').replace(/(?:^|\s)V(?=\s|$)/g,'').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
export function isReferenceAnswer(value) {
  return referenceOnly.has(createHash('sha256').update(compact(value)).digest('hex'));
}
export function similarAnswer(a,b) {
  const x=compact(a), y=compact(b);
  if (!x || !y) return false;
  if (x===y) return true;
  if (Math.min(x.length,y.length)<14) return false;
  const grams = s=>new Set(Array.from({length:s.length-3},(_,i)=>s.slice(i,i+4)));
  const left=grams(x), right=grams(y);
  const common=[...left].filter(g=>right.has(g)).length;
  return 2*common/(left.size+right.size)>=.78;
}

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

  if (item?.answer && isReferenceAnswer(item.answer)) reasons.push("annotation_reference");
  if (/(?:^|\s)V(?=\s|$)/.test(blob)) reasons.push("practice_marker");
  const recent = ctx.recentAnswers || [];
  if (item?.answer && recent.some((r) => similarAnswer(r,item.answer))) {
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
