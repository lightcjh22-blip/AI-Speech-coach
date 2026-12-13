import { buildAxisReport, buildRadar } from './axisReport.js';
import { aggregateImpressions } from './listenerImpression.js';
/**
 * Recent speaking profile from stored takes.
 * This is a window over evidence, not a new speaking-ability score.
 * Cumulative axis unlocks stay on the full history.
 */

import { existsSync } from "node:fs";
import { isMockSttTake } from "./axes.js";
import { buildTakeFeedback } from "./takeFeedback.js";
import { buildPersonalizedPractice } from './personalizedPractice.js';
import { recentMeasurementDetails } from './measurementDetails.js';
import { storedAnalysisFailure } from './analysisFailure.js';
import { transcriptEvidence } from './transcriptEvidence.js';

export const PROFILE_LIMIT = 10;

export const PROFILE_SCOPE_NOTE =
  "이 프로필은 지금 브라우저 세션에 저장된 내 녹음만 사용해요. 새로고침해도 같은 세션이면 같은 기록이 보여요.";

function fileKey(take) {
  return take.contentHash || take.sourceHash || take.id;
}

function takeTime(take) {
  const t = Date.parse(take?.createdAt || "");
  return Number.isFinite(t) ? t : 0;
}

function newerThan(a, b) {
  const diff = takeTime(a) - takeTime(b);
  if (diff !== 0) return diff > 0;
  return String(a.id || "") > String(b.id || "");
}

export function isProfileEligible(take) {
  if (!take || storedAnalysisFailure(take)) return false;
  if (isMockSttTake(take)) return false;
  return true;
}

/**
 * Failed and mock takes stay out. Same file hash counts once, keeping the newer row.
 * Reanalysis updates the same take and does not add a recording.
 */
export function selectRecentValidTakes(takes = [], limit = PROFILE_LIMIT) {
  const newestByKey = new Map();
  for (const take of takes) {
    if (!isProfileEligible(take)) continue;
    const key = fileKey(take);
    const prev = newestByKey.get(key);
    if (!prev || newerThan(take, prev)) newestByKey.set(key, take);
  }
  return [...newestByKey.values()]
    .sort((a, b) => (newerThan(b, a) ? 1 : newerThan(a, b) ? -1 : 0))
    .slice(0, limit);
}

function hasValidVowel(take) {
  const vowels = take.observations?.formants?.vowels || [];
  const extra = take.vowelObservations || [];
  return [...vowels, ...extra].some(
    (v) =>
      v &&
      v.status !== "held" &&
      (v.vowel || v.status === "valid") &&
      Number.isFinite(v.f1) &&
      !v.approximate
  );
}

function playable(take) {
  if (take?.wavPath) return existsSync(take.wavPath);
  return take?.hasAudio === true;
}

function strengthRepeat(takes) {
  const groups = new Map();
  for (const take of takes) {
    if (take.practiceMode === "free") continue;
    const script = String(take.scriptText || "").trim();
    if (!script) continue;
    const line = (buildTakeFeedback(take).observations || []).find((text) => text.includes("더 크게"));
    if (!line) continue;
    const key = `${script}::${line}`;
    const list = groups.get(key) || [];
    list.push(take);
    groups.set(key, list);
  }
  let best = null;
  for (const list of groups.values()) {
    if (list.length >= 2 && (!best || list.length > best.length)) best = list;
  }
  return best;
}

function basisLabel(count) {
  if (count <= 0) return "첫 연습 안내";
  if (count < PROFILE_LIMIT) return `현재 녹음 ${count}건 기준`;
  return "최근 녹음 10건 기준";
}

/**
 * @param {object[]} takes full stored history for one user
 */
export function buildSpeakingProfile(takes = [], practiceMode) {
  const history = selectRecentValidTakes(takes, Infinity);
  const selected = history.slice(0,PROFILE_LIMIT);
  const personalized = buildPersonalizedPractice(selected, practiceMode);
  const count = selected.length;
  const vowelTakes = selected.filter(hasValidVowel);
  const rateTakes = selected.filter((t) => t.observations?.rate?.status === "valid");
  const strengthTakes = selected.filter((t) => t.observations?.strength?.status === "valid" || (t.observations?.intensityPraat?.status === 'valid' && Number.isFinite(t.observations.intensityPraat.intensity?.mean)));
  const fluencyTakes = selected.filter((t) => t.observations?.fluency?.status === "valid");

  const repeat = strengthRepeat(selected);
  let observation;
  let evidenceTakes = [];
  let scope = "최근 녹음에서 관찰한 점";

  if (count === 0) {
    observation = "아직 반영할 녹음이 없어요. 예시 답변을 소리 내어 읽거나 질문에 답해 보세요.";
    scope = "첫 연습";
  } else if (repeat) {
    const line = (buildTakeFeedback(repeat[0]).observations || []).find((text) => text.includes("더 크게"));
    observation = `같은 대본에서 ${line} 이 관찰이 ${repeat.length}번 있었어요.`;
    evidenceTakes = repeat.filter(playable);
    scope = "같은 대본에서 반복된 관찰";
  } else {
    scope = "가장 최근 한 건에서 관찰한 점";
    const latest = selected[0];
    const lines = buildTakeFeedback(latest).observations || [];
    observation = lines[0] || "최근 녹음에서 바로 비교할 차이는 아직 분명하지 않아요.";
    evidenceTakes = playable(latest) ? [latest] : [];
  }

  const nextAction =
    count === 0
      ? "예시 답변을 한 번 소리 내어 읽어 보세요."
      : buildTakeFeedback(selected[0]).nextAction;

  return {
    ...personalized,
    axisReport: buildAxisReport(selected),
    radar: buildRadar(history),
    listenerProfile:aggregateImpressions(takes),
    latestImpressionCoaching:selected[0]?.impressionCoaching || null,
    measurementDetails: recentMeasurementDetails(takes),
    analysisBlocker: storedAnalysisFailure([...takes].sort((a,b)=>takeTime(b)-takeTime(a))[0])?.message || null,
    scopeNote: PROFILE_SCOPE_NOTE,
    basisLabel: basisLabel(count),
    recordingCount: count,
    selectedTakeIds: selected.map((t) => t.id),
    updatedAt: selected[0]?.createdAt || null,
    records: selected.map(t => ({id:t.id,createdAt:t.createdAt,question:t.question || '',hasAudio:playable(t)})),
    radarEvidence: [
      {id:'rate',label:'속도',takeIds:rateTakes.map(t=>t.id)},
      {id:'clarity',label:'발음 점검',takeIds:selected.filter(t=>transcriptEvidence(t).status==='valid'||hasValidVowel(t)).map(t=>t.id)},
      {id:'strength',label:'성량·강약',takeIds:strengthTakes.map(t=>t.id)},
      {id:'fluency',label:'유창성',takeIds:fluencyTakes.map(t=>t.id)},
      {id:'impression',label:'운율 관찰',takeIds:selected.filter(t=>t.impressionCompare?.status==='valid').map(t=>t.id)},
    ],
    observationScope: scope,
    observation,
    nextAction: personalized.recommendation.instruction,
    listenTakeIds: evidenceTakes.map((t) => t.id),
    items: [
      {
        id: "pronunciation", latestScore: null,
        label: "발음 점검 · 전사 참고",
        basis: `전사·시간 근거 ${selected.filter(t=>t.practiceMode!=='free' && transcriptEvidence(t).status==='valid').length}건 · 음소 정확도 평가 아님`,
        count: selected.filter(t=>t.practiceMode!=='free' && transcriptEvidence(t).status==='valid').length,
      },
      {
        id: "vowels",
        label: "모음 비교",
        basis: vowelTakes.length ? `모음 비교 ${vowelTakes.length}건 기준` : "모음 비교 근거 없음",
        count: vowelTakes.length,
      },
      {
        id: "rate",
        label: "속도",
        basis: `속도 ${rateTakes.length}건 기준`,
        count: rateTakes.length,
      },
      {
        id: "strength",
        label: "성량·강약",
        basis: `성량·강약 ${strengthTakes.length}건 기준`,
        count: strengthTakes.length,
      },
      {
        id: "fluency",
        label: "유창성",
        basis: `유창성 ${fluencyTakes.length}건 기준`,
        count: fluencyTakes.length,
      },
      {
        id: "impression",
        label: "실제 발화의 운율",
        basis: `운율 관찰 ${selected.filter(t=>t.impressionCompare?.status === "valid").length}건 기준`,
        count: selected.filter(t=>t.impressionCompare?.status === "valid").length,
        preparing: !selected.some(t=>t.impressionCompare?.status === "valid"),
      },
    ],
  };
}

const RAW_JARGON =
  /\d+(\.\d+)?\s*(dB|Hz|음절\s*\/\s*초)|F0|F1|F2|\bRMS\b|\bheld\b|\bfallback\b|자신감|향상|점수/;

export function fallbackProfileExplanation(profile) {
  return {
    observation: profile.observation,
    nextAction: profile.nextAction,
    source: "fallback",
  };
}

/**
 * AI may only restate the verified observation and next action.
 * Invalid or failed output keeps the same fallback sentences.
 */
export async function explainSpeakingProfile(profile) {
  const fallback = fallbackProfileExplanation(profile);
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || !profile) return fallback;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "검증된 관찰과 다음 행동만 쉬운 한국어 한 문장씩으로 다시 말하세요. 새 평가, 점수, 자신감, 향상 단정을 만들지 마세요. JSON만: {\"observation\":string,\"nextAction\":string}",
          },
          {
            role: "user",
            content: JSON.stringify({
              basisLabel: profile.basisLabel,
              observationScope: profile.observationScope,
              observation: profile.observation,
              nextAction: profile.nextAction,
              items: profile.items,
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return fallback;
    const data = await res.json();
    const parsed = JSON.parse(data.choices?.[0]?.message?.content || "{}");
    const observation = String(parsed.observation || "").trim();
    const nextAction = String(parsed.nextAction || "").trim();
    if (!observation || !nextAction) return fallback;
    // Facts, counts and chosen actions are deterministic; reject invented restatements.
    if (observation !== profile.observation || nextAction !== profile.nextAction) return fallback;
    if (RAW_JARGON.test(observation) || RAW_JARGON.test(nextAction)) return fallback;
    if (observation !== profile.observation && !observation.includes(profile.observation.slice(0, 8))) {
      return fallback;
    }
    return { observation, nextAction, source: "live" };
  } catch {
    return fallback;
  }
}
