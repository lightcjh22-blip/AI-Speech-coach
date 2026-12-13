/**
 * Practice goals are actions for one recording, not the five observation axes.
 * Server builds and verifies goals. The client never invents targets.
 */

import { normalizeCompareText, tokenizeWords } from "./align.js";

export const PRACTICE_GOAL_VERSION = 2;

export const GOAL_IDS = [
  "keyword_emphasis",
  "meaningful_pause",
  "speaking_pace",
  "reading_completeness",
  "answer_first",
];

const PARTICLES = [
  "으로부터",
  "에게서",
  "한테서",
  "께서는",
  "에서는",
  "으로는",
  "이라는",
  "라고는",
  "으로의",
  "에서의",
  "부터는",
  "까지는",
  "이라도",
  "에서",
  "으로",
  "에게",
  "한테",
  "께서",
  "부터",
  "까지",
  "처럼",
  "보다",
  "라도",
  "이나",
  "이며",
  "하고",
  "이랑",
  "은",
  "는",
  "이",
  "가",
  "을",
  "를",
  "의",
  "에",
  "와",
  "과",
  "도",
  "만",
  "로",
  "께",
  "랑",
];

const WEAK_WORDS = new Set([
  "먼저",
  "이후",
  "그리고",
  "그래서",
  "하지만",
  "또는",
  "또한",
  "즉",
  "등",
  "수",
  "것",
  "때",
  "점",
  "중",
  "위해",
  "대한",
  "통해",
  "있는",
  "없는",
  "같은",
  "이런",
  "그런",
  "이번",
  "그것",
  "이것",
  "저것",
  "저희",
  "우리",
  "제가",
  "나는",
  "저는",
  "그",
  "이",
  "저",
  "한",
  "및",
  "또",
  "더",
  "잘",
  "바로",
  "다시",
  "함께",
  "서로",
  "어떤",
  "무엇",
  "어떻게",
  "관련",
  "통해",
  "대한",
  "위해",
  "있는",
  "있습니다",
  "하겠습니다",
  "합니다",
  "됩니다",
  "입니다",
  "주세요",
  "드릴게요",
  "있습니다",
]);

const GOAL_COPY = {
  keyword_emphasis: {
    title: "중요한 단어 살려 말하기",
    purpose:
      "중요한 말을 조금 더 두드러지게 표현하면 듣는 사람이 답변의 중심을 파악하는 데 도움이 될 수 있어요.",
    relatedAxis: "strength",
    evaluationMode: "assisted",
  },
  meaningful_pause: {
    title: "문장을 나누어 말하기",
    purpose: "긴 답변을 한 번에 이어 말하는 것보다 내용을 나누어 전달하는 연습이에요.",
    relatedAxis: "fluency",
    evaluationMode: "assisted",
  },
  speaking_pace: {
    title: "서두르지 않고 말하기",
    purpose: "듣는 사람이 내용을 따라올 수 있게 말하는 연습이에요.",
    relatedAxis: "rate",
    evaluationMode: "assisted",
  },
  reading_completeness: {
    title: "중요한 단어 끝까지 읽기",
    purpose: "답변의 핵심 내용이 빠지지 않도록 연습하는 단계예요.",
    relatedAxis: "clarity",
    evaluationMode: "assisted",
  },
  answer_first: {
    title: "결론부터 말하기",
    purpose: "그다음에 그렇게 생각하는 이유나 경험을 덧붙여 보세요.",
    relatedAxis: null,
    evaluationMode: "self_check",
  },
};

export function stripParticle(eojeol) {
  const text = String(eojeol || "").replace(/[.,!?…·"'“”‘’~\-_/\\()[\]{}]/g, "");
  const sorted = [...PARTICLES].sort((a, b) => b.length - a.length);
  for (const particle of sorted) {
    if (text.length - particle.length >= 2 && text.endsWith(particle)) {
      return text.slice(0, -particle.length);
    }
  }
  return text;
}

export function displayKeyword(eojeol) {
  const stem = stripParticle(eojeol);
  return stem.length >= 2 ? stem : String(eojeol || "").trim();
}

function isWeakWord(eojeol) {
  const display = displayKeyword(eojeol);
  if (!display || display.length < 2) return true;

  if (WEAK_WORDS.has(display) || WEAK_WORDS.has(eojeol)) return true;
  if (/^(하|되|있|없|같)/.test(display) && display.length <= 3) return true;
  return false;
}

export function scriptEojeols(script) {
  return tokenizeWords(String(script || "").replace(/\//g, " ")).map((surface, index) => ({
    index,
    surface: surface.replace(/[.,!?…]+$/g, ""),
    displayText: displayKeyword(surface),
    weak: isWeakWord(surface),
  }));
}

export function findOccurrence(script, surface, occurrence = 1) {
  const target = String(surface || "").trim();
  if (!target) return null;
  const want = Math.max(1, Number(occurrence) || 1);
  let seen = 0;
  for (const item of scriptEojeols(script)) {
    if (item.surface === target || normalizeCompareText(item.surface) === normalizeCompareText(target)) {
      seen += 1;
      if (seen === want) return item;
    }
  }
  return null;
}

const addressWord = word => /^(고객님|손님|지원자님|면접관님|여러분|사용자님|선생님)(분)?(들)?(께서는|께서|께|에게|의|이|은|는|을|과|도)?$/.test(word.surface);

function contentWords(script) {
  return scriptEojeols(script).filter((item) => !item.weak && !addressWord(item));
}

function sentenceParts(script) {
  return String(script || "")
    .split(/(?<=[.?!。？！])\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function phraseBoundary(script) {
  const sentences = sentenceParts(script);
  if (sentences.length >= 2) {
    const before = scriptEojeols(sentences[0]).at(-1);
    const after = scriptEojeols(sentences[1])[0];
    if (before && after) {
      return {
        beforeSurface: before.surface,
        afterSurface: after.surface,
        beforeIndex: before.index,
        afterIndex: scriptEojeols(sentences[0]).length + after.index,
        kind: "sentence",
      };
    }
  }
  const raw = String(script || "");
  if (raw.includes(",") || raw.includes("，")) {
    const commaAt = Math.min(
      ...[raw.indexOf(","), raw.indexOf("，")].filter((n) => n >= 0)
    );
    const left = raw.slice(0, commaAt);
    const right = raw.slice(commaAt + 1);
    const before = scriptEojeols(left).at(-1);
    const after = scriptEojeols(right)[0];
    if (before && after && !before.weak && !after.weak) {
      return {
        beforeSurface: before.surface,
        afterSurface: after.surface,
        beforeIndex: before.index,
        afterIndex: scriptEojeols(left).length + after.index,
        kind: "clause",
      };
    }
  }
  return null;
}

function speakingTextOf(script) {
  if (!script) return "";
  if (script.mode === "free") return "";
  return String(script.answer || script.scriptText || "").replace(/\//g, " ").trim();
}

function practiceModeOf(script) {
  if (script?.situation === "현장" || script?.mode === "field") return "field";
  if (script?.mode === "free") return "free";
  return "read";
}

export function goalFitsScript(goalId, script) {
  const mode = practiceModeOf(script);
  const text = speakingTextOf(script);
  if (goalId === "answer_first") return mode === "free";
  if (mode === "free") return goalId === "speaking_pace" || goalId === "answer_first";
  if (!text) return false;
  if (goalId === "keyword_emphasis") return contentWords(text).length >= 2;
  if (goalId === "meaningful_pause") return Boolean(phraseBoundary(text));
  if (goalId === "speaking_pace") return true;
  if (goalId === "reading_completeness") return contentWords(text).length >= 1;
  return false;
}

export function defaultGoalId(script) {
  const mode = practiceModeOf(script);
  if (mode === "free") return "answer_first";
  if (mode === "field") return "meaningful_pause";
  return "keyword_emphasis";
}

function preferredOrder(script) {
  const mode = practiceModeOf(script);
  if (mode === "free") return ["answer_first", "speaking_pace"];
  if (mode === "field") {
    return ["meaningful_pause", "keyword_emphasis", "speaking_pace", "reading_completeness"];
  }
  return ["keyword_emphasis", "reading_completeness", "speaking_pace", "meaningful_pause"];
}

function pickGoalId(script, { lastGoalId, preferId } = {}) {
  const order = preferredOrder(script).filter((id) => goalFitsScript(id, script));
  if (preferId && order.includes(preferId)) return preferId;
  const fallback = defaultGoalId(script);
  const first = order.includes(fallback) ? fallback : order[0];
  if (!first) return modeSafeFallback(script);
  if (lastGoalId && order.includes(lastGoalId)) {
    return order[(order.indexOf(lastGoalId) + 1) % order.length];
  }
  return first;
}

function modeSafeFallback(script) {
  return practiceModeOf(script) === "free" ? "answer_first" : "speaking_pace";
}

function occurrenceOf(script, surface, index) {
  let seen = 0;
  for (const item of scriptEojeols(script)) {
    if (item.surface !== surface) continue;
    seen += 1;
    if (index == null || item.index === index) return seen;
  }
  return seen || 1;
}

function buildTargets(goalId, script) {
  const text = speakingTextOf(script);
  if (goalId === "answer_first" || goalId === "speaking_pace") return [];
  if (goalId === "meaningful_pause") {
    const boundary = phraseBoundary(text);
    if (!boundary) return [];
    return [
      {
        displayText: displayKeyword(boundary.beforeSurface),
        surfaceText: boundary.beforeSurface,
        occurrence: occurrenceOf(text, boundary.beforeSurface, boundary.beforeIndex),
        role: "boundary_before",
        index: boundary.beforeIndex,
      },
      {
        displayText: displayKeyword(boundary.afterSurface),
        surfaceText: boundary.afterSurface,
        occurrence: occurrenceOf(text, boundary.afterSurface, boundary.afterIndex),
        role: "boundary_after",
        index: boundary.afterIndex,
      },
    ];
  }
  const words = contentWords(text);
  if (goalId === "reading_completeness") {
    return words.slice(0, 3).map((word) => ({
      displayText: word.displayText,
      surfaceText: word.surface,
      occurrence: occurrenceOf(text, word.surface, word.index),
      role: "primary",
      index: word.index,
    }));
  }
  // Concrete response actions carry new information; do not always select the first noun.
  const action = words.find((word) => /^(확인|전달|조율|해결|공유|경청|안내|처리|설명|점검|기록|보고|제안|협의)하(겠습니다|고|여|며|는|겠습니다만)$/.test(word.surface));
  const primary = action || words[0];
  const comparison = words.find((word) => word.displayText !== primary?.displayText) || words[1];
  if (!primary || !comparison) return [];
  return [
    {
      displayText: primary.displayText,
      surfaceText: primary.surface,
      occurrence: occurrenceOf(text, primary.surface, primary.index),
      role: "primary",
      index: primary.index,
    },
    {
      displayText: comparison.displayText,
      surfaceText: comparison.surface,
      occurrence: occurrenceOf(text, comparison.surface, comparison.index),
      role: "comparison",
      index: comparison.index,
    },
  ];
}

/** 따옴표 안 마지막 한글 음절에 받침이 있으면 true. */
export function hasFinalConsonant(word) {
  const text = String(word || "").trim();
  const last = [...text].pop() || "";
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  return false;
}

/** 받침이 있으면 이, 모음으로 끝나면 가. */
export function subjectParticle(word) {
  return hasFinalConsonant(word) ? "이" : "가";
}

/** 받침이 있으면 이라는, 모음으로 끝나면 라는. */
export function calledParticle(word) {
  return hasFinalConsonant(word) ? "이라는" : "라는";
}

function instructionFor(goalId, targets) {
  if (goalId === "keyword_emphasis") {
    const word = targets.find((t) => t.role === "primary")?.displayText || "중요한 단어";
    return `이번에는 ‘${word}’${subjectParticle(word)} 귀에 들어오도록 읽어 보세요.`;
  }
  if (goalId === "meaningful_pause") {
    return "서로 다른 내용을 이야기하는 곳에서 잠깐 쉬어 보세요.";
  }
  if (goalId === "speaking_pace") {
    return "문장을 빨리 끝내려고 하지 말고, 듣는 사람이 내용을 따라올 수 있도록 차분하게 말해 보세요.";
  }
  if (goalId === "reading_completeness") {
    return "대본의 주요 단어를 빠뜨리지 않고 읽어 보세요.";
  }
  return "첫 문장에서 질문에 대한 내 생각을 먼저 말해 보세요.";
}

export function buildPracticeGoal(script, opts = {}) {
  const id = opts.replayGoal?.id && GOAL_IDS.includes(opts.replayGoal.id)
    ? opts.replayGoal.id
    : pickGoalId(script, opts);
  const copy = GOAL_COPY[id] || GOAL_COPY.speaking_pace;
  const targets = opts.replayGoal?.targets?.length
    ? opts.replayGoal.targets
    : buildTargets(id, script);
  const boundary = id === "meaningful_pause" ? phraseBoundary(speakingTextOf(script)) : null;
  return {
    version: PRACTICE_GOAL_VERSION,
    id,
    title: copy.title,
    instruction: opts.replayGoal?.instruction || instructionFor(id, targets),
    purpose: copy.purpose,
    relatedAxis: copy.relatedAxis,
    evaluationMode: copy.evaluationMode,
    targets,
    phraseBoundary: boundary,
    scriptId: script?.id || null,
    measurable: id !== "answer_first",
    selectionReason: { type: /하겠습니다$/.test(targets[0]?.surfaceText || "") ? "key_action" : "content_expression", description: "답변에서 전달할 행동이나 핵심 내용을 담은 실제 표현" },
  };
}

export function snapshotPracticeGoal(goal) {
  if (!goal || !GOAL_IDS.includes(goal.id)) return null;
  return {
    version: Number(goal.version) || PRACTICE_GOAL_VERSION,
    id: goal.id,
    title: String(goal.title || ""),
    instruction: String(goal.instruction || ""),
    purpose: String(goal.purpose || ""),
    relatedAxis: goal.relatedAxis || null,
    evaluationMode: goal.evaluationMode || "assisted",
    targets: Array.isArray(goal.targets)
      ? goal.targets.map((t) => ({
          displayText: String(t.displayText || ""),
          surfaceText: String(t.surfaceText || ""),
          occurrence: Number(t.occurrence) || 1,
          role: String(t.role || "primary"),
          index: Number.isFinite(Number(t.index)) ? Number(t.index) : null,
        }))
      : [],
    phraseBoundary: goal.phraseBoundary
      ? {
          beforeSurface: goal.phraseBoundary.beforeSurface,
          afterSurface: goal.phraseBoundary.afterSurface,
          beforeIndex: goal.phraseBoundary.beforeIndex,
          afterIndex: goal.phraseBoundary.afterIndex,
          kind: goal.phraseBoundary.kind || null,
        }
      : null,
    scriptId: goal.scriptId || null,
    measurable: goal.measurable !== false,
    selectionReason: goal.selectionReason || null,
    recommendation: goal.recommendation ? structuredClone(goal.recommendation) : null,
  };
}

export function verifyPracticeGoal(script, goal) {
  const reasons = [];
  if (!goal || !GOAL_IDS.includes(goal.id)) reasons.push("unknown_goal");
  const mode = practiceModeOf(script);
  if (goal?.id === "answer_first" && mode !== "free") reasons.push("mode_mismatch");
  if (goal?.id && goal.id !== "answer_first" && goal.id !== "speaking_pace" && mode === "free") {
    reasons.push("mode_mismatch");
  }
  const text = speakingTextOf(script) || String(script?.answer || script?.scriptText || "");
  for (const target of goal?.targets || []) {
    const surface = String(target.surfaceText || "").trim();
    if (!surface) {
      reasons.push("empty_target");
      continue;
    }
    if (text && !findOccurrence(text, surface, target.occurrence || 1)) {
      reasons.push("target_missing");
    }
    if (target.displayText && surface && !surface.includes(stripParticle(target.displayText)) && !stripParticle(surface).includes(stripParticle(target.displayText))) {
      reasons.push("display_mismatch");
    }
  }
  if (String(script?.answer || "").includes("/") || String(script?.scriptText || "").includes("/")) {
    reasons.push("practice_marker_in_script");
  }
  return { ok: reasons.length === 0, reasons };
}

export function attachPracticeGoal(script, opts = {}) {
  if (!script || typeof script !== "object") return script;
  const cleanAnswer = String(script.answer || "").replace(/\s*\/\s*/g, " ").replace(/\s+/g, " ").trim();
  const next = { ...script, answer: script.mode === "free" ? "" : cleanAnswer || script.answer || "" };
  if (opts.replayGoal) {
    const verified = verifyPracticeGoal(next, opts.replayGoal);
    next.practiceGoal = verified.ok
      ? snapshotPracticeGoal({ ...opts.replayGoal, scriptId: next.id || opts.replayGoal.scriptId || null })
      : buildPracticeGoal(next, opts);
  } else {
    next.practiceGoal = buildPracticeGoal(next, opts);
  }
  next.strengthTargets = strengthTargetsForGoal(next.practiceGoal);
  return next;
}

// Use the same occurrence for the on-screen cue and the recording measurement.
export function bindSemanticTargets(script, recentWords=[]) {
  const {answer:text,semanticAnalysis:analysis,practiceGoal:goal}=script;
  if (script.replayOfTakeId || !goal || !text) return;
  const words=scriptEojeols(text);
  const offsets=[...text.matchAll(/\S+/g)].map(m=>m.index);
  if (words.length!==offsets.length) return;
  const target=(w,role,displayText=w.displayText)=>({
    role,displayText,index:w.index,surfaceText:w.surface,occurrence:occurrenceOf(text,w.surface,w.index)
  });
  if (goal.id==="keyword_emphasis") {
    const used=w=>recentWords.includes(w.displayText) || recentWords.includes(w.surface);
    const letters=s=>s.replace(/[^\p{L}\p{N}]/gu,"").length;
    const cues=(analysis?.emphasis||[]).filter(e=>e.priority==="primary" && offsets.includes(e.startIndex)
      && e.text.split(/\s+/).length<=2 && !/[.!?。！？,]/.test(e.text) && letters(e.text)<=letters(text)*.35);
    const ranked=cues.map(c=>({cue:c,word:words[offsets.indexOf(c.startIndex)]}))
      .filter(({word})=>!addressWord(word));
    let chosen=ranked.find(({word,cue})=>!used(word) && !recentWords.includes(cue.text.split(/\s+/)[0]));
    const old=words[goal.targets[0]?.index];
    if (!chosen && (!old || used(old) || old.weak || addressWord(old) || ranked.length)) {
      const word=words.find(w=>!w.weak && !addressWord(w) && !used(w) && letters(w.displayText)<=letters(text)*.35);
      if(word) chosen={word,cue:{text:word.displayText,startIndex:offsets[word.index]}};
    }
    if (!chosen) return;
    const {cue:first,word:primary}=chosen;
    const others=words.filter(w=>!w.weak && w.surface!==primary.surface &&
      !cues.some(e=>offsets[w.index]>=e.startIndex && offsets[w.index]<e.endIndex));
    const comparison=others.find(w=>!addressWord(w)) || others[0];
    if (!comparison) return;
    goal.targets=[target(primary,"primary",first.text.split(/\s+/)[0]),target(comparison,"comparison")];
    goal.instruction=instructionFor(goal.id,[{displayText:first.text,role:"primary"}]);
    script.strengthTargets=strengthTargetsForGoal(goal);
  } else if (goal.id==="meaningful_pause" && analysis?.status==="valid") {
    const pauses=analysis.pauses.filter(p=>["recommended","optional"].includes(p.recommendation));
    const kind=p=>/[.?!。？！]$/.test(text.slice(0,p.boundaryIndex).trimEnd())?"sentence":"clause";
    const fits=p=>!goal.recommendation || kind(p)===goal.phraseBoundary?.kind;
    const pause=pauses.find(p=>fits(p)&&p.recommendation==="recommended") || pauses.find(fits);
    if (!pause) return;
    const i=offsets.findIndex(n=>n>=pause.boundaryIndex);
    if (i<1) return;
    const before=words[i-1], after=words[i];
    goal.phraseBoundary={beforeSurface:before.surface,afterSurface:after.surface,beforeIndex:i-1,afterIndex:i,kind:kind(pause)};
    goal.targets=[target(before,"boundary_before"),target(after,"boundary_after")];
    goal.instruction=`‘${before.surface}’ 뒤에서 잠깐 쉬고 ‘${after.surface}’부터 이어 읽어 보세요.`;
  } else return;
  if (goal.recommendation) goal.recommendation.instruction=goal.instruction;
}

export function strengthTargetsForGoal(goal) {
  if (!goal || goal.id !== "keyword_emphasis") return null;
  const primary = (goal.targets || []).find((t) => t.role === "primary");
  const comparison = (goal.targets || []).find((t) => t.role === "comparison");
  if (!primary?.surfaceText || !comparison?.surfaceText) return null;
  return [primary.surfaceText, comparison.surfaceText];
}

export function questionsLookAlike(a, b) {
  const norm = (q) =>
    String(q || "")
      .replace(/\s+/g, "")
      .replace(/[?？!！.,。]/g, "")
      .replace(/(나요|니까|가요|까요|습니까|인가|인지)$/g, "");
  const left = norm(a);
  const right = norm(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.length >= 8 && right.length >= 8 && (left.includes(right) || right.includes(left))) return true;
  const grams = (s) => {
    const set = new Set();
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  };
  const A = grams(left);
  const B = grams(right);
  let hit = 0;
  for (const g of A) if (B.has(g)) hit += 1;
  const denom = Math.max(A.size, B.size, 1);
  return hit / denom >= 0.72;
}

export function parsePracticeGoal(raw) {
  if (!raw) return null;
  if (typeof raw === "object") return snapshotPracticeGoal(raw);
  try {
    return snapshotPracticeGoal(JSON.parse(String(raw)));
  } catch {
    return null;
  }
}

export function highlightTargets(goal) {
  return (goal?.targets || [])
    .filter((t) => t.role === "primary" || t.role === "boundary_before" || t.role === "boundary_after")
    .map((t) => t.surfaceText)
    .filter(Boolean);
}
