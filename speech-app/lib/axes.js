/**
 * Five coaching axes unlock rules (trial product rules from spec §4).
 * Unlock = evidence available to compare/view — not a quality score threshold.
 */

export const AXIS_IDS = [
  "rate",
  "clarity",
  "strength",
  "fluency",
  "impression",
];

export const AXIS_LABELS = {
  rate: "속도",
  clarity: "발음·명료도",
  strength: "성량·강약",
  fluency: "유창성",
  impression: "목표 발화와 운율 비교",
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

/**
 * Recompute unlock state from stored valid observations across takes.
 * @param {Array<object>} takes — history takes with observations / etri / impression
 */
export function computeAxes(takes = []) {
  const evidence = {
    rate: [],
    clarity: [], // { vowel, takeId }
    strength: [],
    fluency: [],
    impression: [],
  };

  const seenFileKeys = new Set();

  for (const take of takes) {
    if (!take || take.status === "failed") continue;
    // Mock / fallback STT must not unlock axes or count as real spoken evidence.
    if (isMockSttTake(take)) continue;
    // Idempotency: same account + same file content hash should not double-count
    const fileKey = take.contentHash || take.sourceHash || take.id;
    const obs = take.observations || {};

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

    if (obs.strength?.status === "valid") {
      const key = `strength:${fileKey}`;
      if (!seenFileKeys.has(key)) {
        evidence.strength.push({ takeId: take.id, words: obs.strength.words });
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
      evidenceCount: evidence.clarity.length,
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
          evidence.impression.length >= 1 ? null : "참고 발화 준비 중",
      },
      evidenceCount: evidence.impression.length,
      score: null,
    },
  };

  const unlockedCount = AXIS_IDS.filter((id) => axes[id].unlocked).length;
  const percent = Math.round((unlockedCount / 5) * 100);

  return {
    axes,
    unlockedCount,
    percent,
    label: `${unlockedCount}/5축 열림 · ${percent}%`,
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
