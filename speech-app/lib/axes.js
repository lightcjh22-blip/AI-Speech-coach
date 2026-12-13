/**
 * Five coaching axes unlock rules (trial product rules from spec §4).
 * Unlock = evidence available to compare/view — not a quality score threshold.
 */

import { storedAnalysisFailure } from './analysisFailure.js';
import { transcriptEvidence } from './transcriptEvidence.js';

export const AXIS_IDS = [
  "rate",
  "clarity",
  "strength",
  "fluency",
  "impression",
];

export const AXIS_LABELS = {
  rate: "속도",
  clarity: "발음 점검·전사 참고",
  strength: "성량·강약",
  fluency: "유창성",
  impression: "실제 발화의 운율",
};

/**
 * True when the take's transcript came from mock STT (no live provider).
 * Mock text must not unlock axes or count as real user speech history evidence.
 * @param {object} take
 */
export function isMockSttTake(take) {
  if (!take) return false;
  if (take.transcriptIsMock === true) return true;
  if (take.sttProvider === "mock") return true;
  if (take.sttMode === "fallback" && take.sttProvider !== "elevenlabs" && take.sttProvider !== "openai") {
    return true;
  }
  return false;
}

/** 5-point ETRI raw score. Low scores still count as a completed evaluation. */
export function etriScoreNumber(raw) {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return null;
  if (n < 1 || n > 5) return null;
  return n;
}

export function isScriptedReadingTake(take) {
  const mode = take?.practiceMode;
  if (mode === "free" || mode === "내 말로 답하기" || mode === "내말로") return false;
  return mode === "read" || mode === "field" || !mode;
}

/**
 * Scripted reading with a successful ETRI evaluation and a numeric score on the 5-point scale.
 * Free answers, failed/held/skipped evaluations, mock STT, and failed takes do not count.
 */
export function isValidEtriEvidence(take) {
  if (!take || take.status === "failed") return false;
  if (isMockSttTake(take)) return false;
  if (!isScriptedReadingTake(take)) return false;
  const etri = take.etri;
  if (!etri || etri.status !== "valid") return false;
  return etriScoreNumber(etri.rawScore) != null;
}

function takeTime(take) {
  const t = Date.parse(take?.createdAt || "");
  return Number.isFinite(t) ? t : 0;
}

function clarityHint(etriLatest, hasVowelEvidence) {
  if (etriLatest) {
    return `최근 대본 읽기 발음평가: ${etriLatest.rawScore}/5점. 이 점수는 해당 대본을 읽은 결과예요.`;
  }
  if (hasVowelEvidence) return "여러 녹음에서 같은 모음을 비교할 수 있어요.";
  return "전사와 단어 시간 정보가 확보되면 발음 점검 후보를 확인할 수 있어요. 개별 음소의 정확도 점수는 제공하지 않아요.";
}

/**
 * Recompute unlock state from stored valid observations across takes.
 * @param {Array<object>} takes — history takes with observations / etri / impression
 */
export function computeAxes(takes = []) {
  const evidence = {
    rate: [],
    clarity: [], // { vowel, takeId }
    etri: [], // { takeId, rawScore, createdAt, scriptText }
    transcript: [],
    strength: [],
    fluency: [],
    impression: [],
  };

  const seenFileKeys = new Set();

  for (const take of takes) {
    if (!take || storedAnalysisFailure(take)) continue;
    // Mock / fallback STT must not unlock axes or count as real spoken evidence.
    if (isMockSttTake(take)) continue;
    // Idempotency: same account + same file content hash should not double-count
    const fileKey = take.contentHash || take.sourceHash || take.id;
    const obs = take.observations || {};
    if (transcriptEvidence(take).status === 'valid' && !seenFileKeys.has(`transcript:${fileKey}`)) {
      evidence.transcript.push({takeId:take.id}); seenFileKeys.add(`transcript:${fileKey}`);
    }

    if (obs.rate?.status === "valid" && obs.rate.spokenSyllables > 0) {
      if (!seenFileKeys.has(`rate:${fileKey}`)) {
        evidence.rate.push({ takeId: take.id, ...obs.rate });
        seenFileKeys.add(`rate:${fileKey}`);
      }
    }

    const vowels = (obs.formants?.vowels || []).filter(
      (v) => v && v.status !== "held" && v.vowel && Number.isFinite(v.f1)
    );
    // Also accept explicit vowelObservations on take
    const extra = (take.vowelObservations || []).filter((v) => v?.status === "valid");
    for (const v of [...vowels, ...extra]) {
      const key = `clarity:${fileKey}:${v.vowel}`;
      if (seenFileKeys.has(key)) continue;
      // Only count validated independent measures
      if (v.approximate) continue;
      evidence.clarity.push({ takeId: take.id, vowel: v.vowel, f1: v.f1, f2: v.f2 });
      seenFileKeys.add(key);
    }

    if (isValidEtriEvidence(take)) {
      const key = `clarity-etri:${fileKey}`;
      if (!seenFileKeys.has(key)) {
        evidence.etri.push({
          takeId: take.id,
          rawScore: etriScoreNumber(take.etri.rawScore),
          createdAt: take.createdAt || null,
          scriptText: take.scriptText || "",
        });
        seenFileKeys.add(key);
      }
    }

    if (obs.strength?.status === "valid" || (obs.intensityPraat?.status === 'valid' && Number.isFinite(obs.intensityPraat.intensity?.mean))) {
      const key = `strength:${fileKey}`;
      if (!seenFileKeys.has(key)) {
        evidence.strength.push({ takeId: take.id, words: obs.strength?.words || [], intensity:obs.intensityPraat || null });
        seenFileKeys.add(key);
      }
    }

    if (obs.fluency?.status === "valid") {
      const key = `fluency:${fileKey}`;
      if (!seenFileKeys.has(key)) {
        evidence.fluency.push({
          takeId: take.id,
          pauseCount: obs.fluency.pauseCount,
          pauseRatio: obs.fluency.pauseRatio,
        });
        seenFileKeys.add(key);
      }
    }

    if (take.impressionCompare?.status === "valid") {
      const key = `impression:${fileKey}:${take.impressionCompare.refId || ""}`;
      if (!seenFileKeys.has(key)) {
        evidence.impression.push({ takeId: take.id, ...take.impressionCompare });
        seenFileKeys.add(key);
      }
    }
  }

  const clarityVowels = new Set(evidence.clarity.map((e) => e.vowel));
  // Unlock clarity: 2 distinct vowels × 2 independent valid takes each
  let clarityUnlocked = false;
  const byVowel = {};
  for (const e of evidence.clarity) {
    byVowel[e.vowel] = byVowel[e.vowel] || new Set();
    byVowel[e.vowel].add(e.takeId);
  }
  const vowelsWith2 = Object.entries(byVowel).filter(([, set]) => set.size >= 2);
  if (vowelsWith2.length >= 2) clarityUnlocked = true;
  const etriUnlocked = evidence.etri.length >= 1;
  if (etriUnlocked || evidence.transcript.length) clarityUnlocked = true;
  const etriLatest = evidence.etri
    .slice()
    .sort((a, b) => takeTime(b) - takeTime(a) || String(b.takeId).localeCompare(String(a.takeId)))[0] || null;

  const axes = {
    rate: {
      id: "rate",
      label: AXIS_LABELS.rate,
      unlocked: evidence.rate.length >= 1,
      progress: { have: Math.min(1, evidence.rate.length), need: 1 },
      evidenceCount: evidence.rate.length,
      score: null,
    },
    clarity: {
      id: "clarity",
      label: AXIS_LABELS.clarity,
      unlocked: clarityUnlocked,
      progress: {
        vowelsWithEvidence: [...clarityVowels],
        vowelTakeCounts: Object.fromEntries(
          Object.entries(byVowel).map(([k, v]) => [k, v.size])
        ),
        haveDistinctVowelsWith2: vowelsWith2.length,
        needDistinctVowelsWith2: 2,
        tablePreviewAvailable: evidence.clarity.length >= 1,
      },
      badge: evidence.clarity.length >= 1 ? "모음 분석 열림" : null,
      evidenceCount: new Set([...evidence.clarity,...evidence.etri,...evidence.transcript].map(row=>row.takeId)).size,
      transcriptCount: evidence.transcript.length,
      etriCount: evidence.etri.length,
      etriLatest,
      unlockReasons: [
        ...(evidence.transcript.length ? ['transcript_review'] : []),
        ...(etriUnlocked ? ["etri"] : []),
        ...(vowelsWith2.length >= 2 ? ["vowels"] : []),
      ],
      hint: evidence.transcript.length ? '실제 전사와 녹음에서 발음 점검 후보를 확인할 수 있어요. 전사 차이는 인식 오류일 수도 있으며, 음소별 발음 정확도 점수는 제공하지 않아요.' : clarityHint(etriLatest, evidence.clarity.length >= 1),
      score: null,
    },
    strength: {
      id: "strength",
      label: AXIS_LABELS.strength,
      unlocked: evidence.strength.length >= 1,
      progress: { have: Math.min(1, evidence.strength.length), need: 1 },
      evidenceCount: evidence.strength.length,
      score: null,
    },
    fluency: {
      id: "fluency",
      label: AXIS_LABELS.fluency,
      unlocked: evidence.fluency.length >= 1,
      progress: { have: Math.min(1, evidence.fluency.length), need: 1 },
      evidenceCount: evidence.fluency.length,
      score: null,
    },
    impression: {
      id: "impression",
      label: AXIS_LABELS.impression,
      unlocked: evidence.impression.length >= 1,
      progress: {
        have: Math.min(1, evidence.impression.length),
        need: 1,
        refReady: evidence.impression.length >= 1,
        message:
          evidence.impression.length >= 1 ? null : "전사·음높이·강도·쉼 근거 대기",
      },
      evidenceCount: evidence.impression.length,
      preparing: evidence.impression.length < 1,
      hint:
        evidence.impression.length >= 1
          ? "실제 전사의 시간 구간과 음높이·강도·쉼을 관찰할 근거가 있어요."
          : "실제 발화의 운율는 준비 중이에요.",
      score: null,
    },
  };

  const unlockedCount = AXIS_IDS.filter((id) => axes[id].unlocked).length;
  const percent = Math.round((unlockedCount / 5) * 100);

  return {
    axes,
    unlockedCount,
    percent,
    label: `분석 가능한 항목 ${unlockedCount}개 / 5개`,
    radar: AXIS_IDS.map((id) => ({
      id,
      label: axes[id].label,
      unlocked: axes[id].unlocked,
      // Uncomputed ability scores stay null
      value: axes[id].unlocked ? axes[id].score : null,
    })),
    newlyUnlocked: [], // filled by caller comparing previous state
  };
}

/**
 * Diff previous unlocked set vs current for profile notifications.
 * @param {string[]} prevUnlockedIds
 * @param {ReturnType<typeof computeAxes>} current
 */
export function newlyUnlockedAxes(prevUnlockedIds, current) {
  const prev = new Set(prevUnlockedIds || []);
  return AXIS_IDS.filter((id) => current.axes[id].unlocked && !prev.has(id));
}
