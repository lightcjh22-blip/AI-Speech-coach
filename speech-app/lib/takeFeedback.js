/**
 * Turn one take into practice-feedback copy.
 * Measurements stay stored; the default card only shows claims the take supports.
 */

import { etriScoreNumber, isMockSttTake, isScriptedReadingTake, isValidEtriEvidence } from "./axes.js";
import { findWordSpan, normalizeCompareText } from "./align.js";
import { calledParticle, displayKeyword, hasFinalConsonant, subjectParticle } from "./practiceGoals.js";
import { comparePractice, targetObservation } from './personalizedPractice.js';
import { pronunciationUnavailableText } from './pronunciationStatus.js';
import { transcriptEvidence } from './transcriptEvidence.js';

/** Conservative loudness gap before naming which word was louder. */
export const STRENGTH_DIFF_DB = 3;

const RAW_JARGON =
  /\d+(\.\d+)?\s*(dB|Hz|음절\s*\/\s*초)|F0|F1|F2|\bRMS\b|\bheld\b|\bfallback\b|take_[a-z0-9]+|검색 miss/i;

export function containsRawJargon(text) {
  return RAW_JARGON.test(String(text || ""));
}

export function formatRecordingWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatChatClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatChatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(d);
}

export function seoulDayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function validStrengthWords(obs) {
  if (obs?.strength?.status !== "valid") return [];
  return (obs.strength.words || []).filter(
    (w) => w && w.status === "valid" && Number.isFinite(w.relativeDb) && w.end > w.start
  );
}

/** 받침이 있으면 을, 모음으로 끝나면 를. */
export function objectParticle(word) {
  const text = String(word || "").trim();
  return hasFinalConsonant(text) ? "을" : "를";
}

function strengthObservation(obs, targets) {
  const words = validStrengthWords(obs);
  if (words.length < 2) return null;
  let pair = words;
  if (targets?.length >= 2) {
    const matched = targets
      .map((surface) =>
        words.find(
          (word) =>
            normalizeCompareText(word.surface) === normalizeCompareText(surface) ||
            normalizeCompareText(word.surface).includes(normalizeCompareText(displayKeyword(surface)))
        )
      )
      .filter(Boolean);
    if (matched.length < 2) return null;
    pair = matched;
  }
  const [a, b] = pair;
  const diff = a.relativeDb - b.relativeDb;
  if (Math.abs(diff) < STRENGTH_DIFF_DB) return null;
  const louder = diff > 0 ? a : b;
  const quieter = diff > 0 ? b : a;
  return {
    text: `‘${quieter.surface}’보다 ‘${louder.surface}’${objectParticle(louder.surface)} 더 크게 말했어요.`,
    louder,
    quieter,
  };
}

export function finiteSpan(start, end) {
  const from = Number(start);
  const to = Number(end);
  return Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from;
}

function recordingDuration(take) {
  const explicit = Number(take?.durationSec);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  let max = 0;
  for (const word of take?.words || []) {
    const end = Number(word?.end);
    if (Number.isFinite(end) && end > max) max = end;
  }
  const speechEnd = Number(take?.observations?.rate?.speechEnd);
  if (Number.isFinite(speechEnd) && speechEnd > max) max = speechEnd;
  return max > 0 ? max : null;
}

function clampSpan(start, end, duration) {
  let from = Math.max(0, Number(start));
  let to = Number(end);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  if (Number.isFinite(duration) && duration > 0) {
    from = Math.min(from, duration);
    to = Math.min(to, duration);
  }
  if (!(to > from)) return null;
  return { start: +from.toFixed(3), end: +to.toFixed(3) };
}

/** 받침이 있으면 과, 모음으로 끝나면 와. */
export function pairParticle(word) {
  return objectParticle(word) === "을" ? "과" : "와";
}

export function pairListenLabel(first, second) {
  const left = String(first || "").trim();
  const right = String(second || "").trim();
  if (!left || !right) return "";
  return `‘${left}’${pairParticle(left)} ‘${right}’ 이어 듣기`;
}

function speechWindow(take) {
  const start = Number(take?.observations?.rate?.speechStart);
  const end = Number(take?.observations?.rate?.speechEnd);
  return {
    start: Number.isFinite(start) ? start : null,
    end: Number.isFinite(end) ? end : null,
  };
}

function internalPauses(take) {
  const obs = take?.observations;
  const pauses = obs?.fluency?.status === "valid" ? obs.fluency.internalPauses || [] : [];
  const window = speechWindow(take);
  return pauses.filter((pause) => {
    if (!pause || !finiteSpan(pause.start, pause.end)) return false;
    if (window.start != null && pause.end <= window.start + 0.05) return false;
    if (window.end != null && pause.start >= window.end - 0.05) return false;
    return true;
  });
}

function pauseAround(take, pause) {
  const words = (take?.words || []).filter((word) => word && finiteSpan(word.start, word.end));
  const before = [...words].reverse().find((word) => Number(word.end) <= Number(pause.start) + 0.02);
  const after = words.find((word) => Number(word.start) >= Number(pause.end) - 0.02);
  const rawStart = before ? Number(before.start) : Number(pause.start) - 0.4;
  const rawEnd = after ? Number(after.end) : Number(pause.end) + 0.4;
  const span = clampSpan(rawStart, rawEnd, recordingDuration(take));
  if (!span) return null;
  return {
    kind: "pause",
    label: "잠깐 멈춘 부분 듣기",
    start: span.start,
    end: span.end,
  };
}

function pauseListen(take, boundary) {
  const pauses = internalPauses(take);
  if (!pauses.length) return null;
  if (boundary?.beforeSurface && boundary?.afterSurface) {
    const before = findWordSpan(take.words, boundary.beforeSurface);
    const after = findWordSpan(take.words, boundary.afterSurface);
    if (before && after && before.end <= after.start + 0.05) {
      const hit = pauses.find(
        (pause) => pause.start >= before.end - 0.08 && pause.end <= after.start + 0.08
      );
      if (hit) return pauseAround(take, hit);
      return null;
    }
    return null;
  }
  return pauseAround(take, pauses[0]);
}

function wordCovered(transcript, alignment, surface) {
  const target = normalizeCompareText(surface);
  const stem = normalizeCompareText(displayKeyword(surface));
  const blob = normalizeCompareText(transcript || alignment?.rawTranscript || "");
  if (!target) return false;
  if (blob.includes(target) || (stem && blob.includes(stem))) return true;
  const misses = alignment?.misses || [];
  return !misses.some((miss) => {
    const item = normalizeCompareText(typeof miss === "string" ? miss : miss?.surface);
    return item && (item === target || item.includes(stem) || stem.includes(item));
  });
}

function alignmentTrustworthy(take) {
  if (!take?.alignment || take.alignment.mode === "free") return false;
  if (isMockSttTake(take)) return false;
  const rate = Number(take.alignment.matchRate);
  return Number.isFinite(rate) && rate >= 0.45 && String(take.transcript || "").trim().length > 0;
}

function firstSentence(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  const match = raw.match(/^(.+?[.?!。？！]|[^.?!。？！]+)/);
  return (match?.[1] || raw).trim();
}

function previousComparableTake(take, previousTakes = []) {
  const scriptId = take.scriptId || take.practiceGoal?.scriptId || null;
  const scriptText = String(take.scriptText || "").trim();
  const mode = take.practiceMode;
  return [...previousTakes]
    .filter((row) => row && row.id !== take.id)
    .filter((row) => !isMockSttTake(row) && row.status !== "failed")
    .filter((row) => !take.createdAt || !row.createdAt || row.createdAt < take.createdAt)
    .filter((row) => !take.contentHash || row.contentHash !== take.contentHash)
    .filter((row) => row.practiceMode === mode)
    .filter((row) => {
      return mode !== 'free' && scriptText && String(row.scriptText || "").trim() === scriptText &&
        String(row.question || '') === String(take.question || '');
    })
    .filter((row) => row.observations?.rate?.status === "valid" && Number.isFinite(row.observations.rate.syllablesPerSec))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0] || null;
}

function goalStrengthTargets(goal) {
  if (!goal || goal.id !== "keyword_emphasis") return null;
  const primary = (goal.targets || []).find((t) => t.role === "primary");
  const comparison = (goal.targets || []).find((t) => t.role === "comparison");
  if (!primary?.surfaceText || !comparison?.surfaceText) return null;
  return [primary.surfaceText, comparison.surfaceText];
}

function missedWords(alignment) {
  if (!alignment || alignment.mode === "free") return [];
  return (alignment.misses || [])
    .map((m) => (typeof m === "string" ? m : m?.surface))
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .slice(0, 3);
}

/**
 * @param {object} take
 * @param {{ restored?: boolean }} [opts]
 */
export function buildTakeFeedback(take = {}, opts = {}) {
  const reading = isScriptedReadingTake(take) && take.practiceMode !== "free";
  const goal = take.practiceGoal && take.practiceGoal.id ? take.practiceGoal : null;
  const practiceTitle = goal?.title
    ? `이번 연습 · ${goal.title}`
    : reading
      ? "이번 대본 읽기"
      : "이번 면접 답변";
  const title = practiceTitle;
  const when = formatRecordingWhen(take.createdAt);

  const mock = isMockSttTake(take);
  const failed = take.status === "failed";
  const notes = [];
  if (mock) {
    notes.push("실제 음성을 분석한 결과가 아니어서 연습 기록에 반영하지 않았어요.");
  }
  if (failed) {
    notes.push("이번 녹음은 분석을 마치지 못했어요.");
  }

  const observations = [];
  const listens = [];
  const canHear = take.hasAudio !== false && opts.hasAudio !== false;
  const designated = goalStrengthTargets(goal);
  if (!mock && !failed) {
    if (goal?.id === "keyword_emphasis") {
      const strength = strengthObservation(take.observations, designated);
      if (strength) observations.push(strength.text);
    } else if (!goal) {
      const strength = strengthObservation(take.observations);
      if (strength) observations.push(strength.text);
      const misses = missedWords(take.alignment);
      if (misses.length) {
        const lastMiss = misses[misses.length - 1];
        observations.push(`대본의 ‘${misses.join("’, ‘")}’${subjectParticle(lastMiss)} 들리지 않았어요.`);
      }
    }

    if (goal?.id === "meaningful_pause") {
      const verifiedPause = targetObservation(take, 'target_pause');
      const pause = verifiedPause?.pattern === 'present' ? { kind: 'pause', label: '내용을 나눈 부분 듣기', ...verifiedPause.spans[0] } : null;
      if (pause) {
        observations.push(`‘${verifiedPause.text}’ 뒤에서 잠깐 쉬고 다음 내용을 이어 말했어요.`);
        listens.push(pause);
      }
    } else {
      const pause = pauseListen(take);
      if (pause) listens.push(pause);
    }

    if (goal?.id === "speaking_pace") {
      const previous = previousComparableTake(take, opts.previousTakes || []);
      const currentRate = take.observations?.rate;
      if (
        previous &&
        currentRate?.status === "valid" &&
        Number.isFinite(currentRate.syllablesPerSec)
      ) {
        const delta = currentRate.syllablesPerSec - previous.observations.rate.syllablesPerSec;
        if (Math.abs(delta) < 0.35) {
          observations.push("이전 같은 문장 녹음과 비슷한 속도로 말할 수 있어요.");
        } else if (delta < 0) {
          observations.push("이전 같은 문장 녹음보다 조금 더 천천히 말한 쪽으로 들릴 수 있어요. 느린 말이 항상 더 좋다는 뜻은 아니에요.");
        } else {
          observations.push("이전 같은 문장 녹음보다 조금 더 빠르게 말한 쪽으로 들릴 수 있어요. 빠른 말이 항상 나쁘다는 뜻은 아니에요.");
        }
      }
    }

    if (goal?.id === "reading_completeness" && reading && alignmentTrustworthy(take)) {
      const missing = (goal.targets || [])
        .filter((target) => target.role === "primary")
        .filter((target) => !wordCovered(take.transcript, take.alignment, target.surfaceText || target.displayText))
        .map((target) => target.displayText || target.surfaceText)
        .filter(Boolean);
      if (missing.length) {
        observations.push(
          `굵게 표시된 ‘${missing.join("’, ‘")}’${subjectParticle(missing[missing.length - 1])} 이번 전사에서 바로 확인되지 않았어요. 실제로 빠졌는지는 녹음을 다시 들어 확인해 보세요.`
        );
      }
    }

    if (goal?.id === "answer_first") {
      const sentence = firstSentence(take.transcript);
      if (sentence) {
        observations.push(`첫 문장으로 들린 말은 ‘${sentence}’예요. 질문에 대한 생각이 먼저 나왔는지 직접 확인해 보세요.`);
      }
    }

    const listenWords = designated
      ? designated
          .map((surface) => {
            const measured = validStrengthWords(take.observations).find(
              (word) =>
                normalizeCompareText(word.surface) === normalizeCompareText(surface) ||
                normalizeCompareText(word.surface).includes(normalizeCompareText(displayKeyword(surface)))
            );
            if (measured && finiteSpan(measured.start, measured.end)) return measured;
            const span = findWordSpan(take.words, surface);
            return span ? { surface, start: span.start, end: span.end, status: "valid", relativeDb: 0 } : null;
          })
          .filter(Boolean)
      : validStrengthWords(take.observations).filter((word) => finiteSpan(word.start, word.end));
    const pairSource = designated
      ? listenWords
      : validStrengthWords(take.observations).filter((word) => finiteSpan(word.start, word.end));
    if (pairSource.length >= 2) {
      const duration = recordingDuration(take);
      const spans = pairSource.slice(0, 2).map((w) => {
        const span = clampSpan(w.start, w.end, duration);
        return span ? { surface: w.surface, start: span.start, end: span.end } : null;
      });
      if (spans[0] && spans[1]) {
        listens.push({
          kind: "words",
          label: pairListenLabel(spans[0].surface, spans[1].surface),
          spans,
        });
      }
    }
  }

  let pronunciation = null;
  if (mock) {
    pronunciation = null;
  } else if (take.etri?.reasonCode === 'disabled_by_configuration') {
    const evidence = transcriptEvidence(take);
    pronunciation = {kind:'transcript_reference',text:evidence.status === 'valid' ? '발음 점검은 전사·녹음 참고 분석이에요. 다르게 인식된 부분을 다시 들어 확인하며, 자음·모음별 정확도 점수는 매기지 않아요.' : '개별 발음의 정확도는 평가하지 않았어요. 전사와 녹음을 함께 확인해 주세요.'};
  } else if (reading && isValidEtriEvidence(take)) {
    pronunciation = {
      kind: "score",
      text: `발음평가 ${etriScoreNumber(take.etri.rawScore)}/5점 · 이 대본을 읽은 결과`,
    };
  } else if (reading && take.etri && take.etri.status !== "skipped") {
    pronunciation = {
      kind: "missing",
      text: pronunciationUnavailableText(take.etri),
    };
  } else if (reading && (!take.etri || take.etri.status === "held")) {
    pronunciation = {
      kind: "missing",
      text: pronunciationUnavailableText(take.etri),
    };
  }

  let whyItMatters = "";
  let nextAction = "";
  let listenFor = "";
  const primaryWord = goal?.targets?.find((t) => t.role === "primary")?.displayText || "";

  if (failed) {
    nextAction = reading
      ? "같은 문장을 다시 소리 내어 읽어 보세요."
      : "같은 질문에 한 번 더 내 말로 답해 보세요.";
    listenFor = canHear ? "다시 들을 때는 이번 녹음과 다음 녹음을 나란히 들어 보세요." : "";
  } else if (goal?.id === "keyword_emphasis") {
    whyItMatters = goal.purpose || "중요한 말을 살려 읽으면 답변의 중심이 더 잘 전달될 수 있어요.";
    nextAction = primaryWord
      ? `같은 문장을 다시 읽으면서 ‘${primaryWord}’${subjectParticle(primaryWord)} 귀에 들어오는지 확인해 보세요.`
      : "같은 문장을 다시 읽어 보세요.";
    listenFor = canHear && primaryWord
      ? `녹음을 다시 들으며 ‘${primaryWord}’${calledParticle(primaryWord)} 말이 귀에 들어오는지 확인해 보세요.`
      : "";
  } else if (goal?.id === "meaningful_pause") {
    whyItMatters = goal.purpose || "내용을 나누어 말하면 듣는 사람이 따라가기 쉬울 수 있어요.";
    nextAction = "같은 문장을 다시 읽으면서 서로 다른 내용 사이에서 잠깐 쉬어 보세요.";
    listenFor = canHear ? "다시 들을 때 내용이 바뀌는 곳에서 잠깐 쉬었는지 확인해 보세요." : "";
  } else if (goal?.id === "speaking_pace") {
    whyItMatters = goal.purpose || "듣는 사람이 내용을 따라올 수 있게 말하는 연습이에요.";
    nextAction = reading
      ? "같은 문장을 다시 읽으면서 문장 끝까지 서두르지 말고 말해 보세요."
      : "같은 질문에 다시 답하면서 문장 끝까지 서두르지 말고 말해 보세요.";
    listenFor = canHear ? "다시 들을 때 듣는 사람이 내용을 따라올 수 있는 속도인지 확인해 보세요." : "";
  } else if (goal?.id === "reading_completeness") {
    whyItMatters = goal.purpose || "답변의 핵심 내용이 빠지지 않도록 연습하는 단계예요.";
    nextAction = "같은 문장을 다시 읽으면서 굵게 표시된 단어를 빠뜨리지 말고 읽어 보세요.";
    listenFor = canHear ? "다시 들을 때 굵게 표시된 단어가 모두 들리는지 확인해 보세요." : "";
  } else if (goal?.id === "answer_first") {
    whyItMatters = "첫 문장에서 생각을 먼저 말하면 듣는 사람이 답의 방향을 빨리 알 수 있어요.";
    nextAction = "같은 질문에 다시 답하면서 첫 문장에 내 생각을 먼저 말해 보세요.";
    listenFor = canHear ? "다시 들을 때 첫 문장에 질문에 대한 생각이 먼저 나오는지 확인해 보세요." : "";
  } else if (reading) {
    nextAction = "같은 문장을 다시 소리 내어 읽어 보세요.";
    listenFor = canHear ? "두 녹음을 들을 때 말이 끊기지 않고 이어지는지 비교해 보세요." : "";
  } else {
    nextAction = "같은 질문에 한 번 더 내 말로 답해 보세요.";
    listenFor = canHear ? "다시 들을 때 전하고 싶은 말이 또렷하게 들리는지 비교해 보세요." : "";
  }

  const details = [];
  if (take.scriptText) details.push({ label: "대본", text: take.scriptText });
  if (take.question && !reading) details.push({ label: "질문", text: take.question });
  if (take.transcript) details.push({ label: "내가 말한 내용", text: take.transcript });
  if (reading && take.alignment?.mode !== "free" && missedWords(take.alignment).length) {
    details.push({
      label: "대본과 다른 말",
      text: missedWords(take.alignment).join(", "),
    });
  }

  return {
    listenerImpression:take.listenerImpression || null,
    impressionCoaching:take.impressionCoaching || null,
    impressionComparison:take.impressionComparison || null,
    comparison: comparePractice(take, opts.previousTakes || []),
    coachingText: take.status !== 'failed' && take.coachMode === 'live' ? take.feedbackText || '' : '',
    textComparison: take.alignment?.textComparison || null,
    title,
    practiceTitle,
    when,
    observations: observations.slice(0, 2),
    whyItMatters,
    listens,
    nextAction: goal?.recommendation?.instruction || nextAction,
    listenFor,
    goal: goal?.title || null,
    practiceGoal: goal,
    goalWord: (goal?.targets || []).filter(t => t.role === 'primary').map(t => t.displayText).join(', ') || null,
    replayLabel: reading ? "같은 문장 다시 연습" : "같은 질문 다시 답하기",
    otherLabel: reading ? "다른 질문 연습" : "다른 질문 연습",
    pronunciation,
    notes,
    details,
    showDetails: details.length > 0,
  };
}

export function coachingLooksSafe(text) {
  return Boolean(text) && !containsRawJargon(text);
}
