/**
 * Coaching feedback via OpenAI GPT — or structured mock when OPENAI_API_KEY unset.
 * Receives verified measures only; never invents confidence scores or arbitrary speed norms.
 */

import { subjectParticle } from "./practiceGoals.js";
import { objectParticle } from "./takeFeedback.js";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";

export function hasLiveLlm() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/**
 * @param {{
 *   profile: object,
 *   script: string,
 *   question?: string,
 *   practiceMode?: string,
 *   transcript: string,
 *   segments?: object[],
 *   words?: object[],
 *   alignment?: object,
 *   observations?: object,
 *   habitSummary?: string,
 *   recentTurns?: object[],
 *   nextScript?: object,
 *   scriptPool?: string[]
 * }} input
 */
const RAW_JARGON =
  /\d+(\.\d+)?\s*(dB|Hz|음절\s*\/\s*초)|F0|F1|F2|\bRMS\b|\bheld\b|\bfallback\b|take_[a-z0-9]+/i;

function withSafeFeedback(result, input) {
  const text = String(result?.feedbackText || "");
  if (text && !RAW_JARGON.test(text)) return result;
  return { ...mockCoach(input), mode: result?.mode || "fallback" };
}

export async function generateFeedback(input) {
  // Personalized facts and the next action have already been verified by the server.
  // Keep counts and comparisons out of unrestricted text generation.
  if (input.verifiedCoaching) {
    const verified = input.verifiedCoaching;
    return { feedbackText: [...verified.currentObservation, verified.purpose,
      ...verified.comparison.changes, verified.nextAction].filter(Boolean).join('\n\n'),
      habits: [], clips: [], mode: 'rules' };
  }
  if (!hasLiveLlm()) return mockCoach(input);
  try {
    return withSafeFeedback(await liveCoach(input), input);
  } catch (err) {
    console.error("[coach] live failed, using fallback", err.message || err);
    return mockCoach(input);
  }
}

async function liveCoach(input) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const obs = summarizeObs(input.observations);
  const align = input.alignment
    ? `일치율=${input.alignment.matchRate ?? "N/A(자유)"} 누락=${(input.alignment.misses || [])
        .map((m) => m.surface)
        .join(",") || "없음"}`
    : "";

  const prior = [
    input.habitSummary ? `누적: ${input.habitSummary}` : "",
    ...(input.recentTurns || []).slice(-3).map(
      (t, i) =>
        `이전#${i + 1}: ${(t.habits || []).join(",")}; ${(t.feedbackText || "").slice(0, 160)}`
    ),
  ]
    .filter(Boolean)
    .join("\n");

  const system = `당신은 한국어 실무 스피치 코치입니다.
규칙:
- 순서는 관찰, 이 연습에서 그 관찰이 중요한 이유, 다음에 바꿀 점, 비교할 때 들을 점입니다.
- 이번 연습 목표가 있으면 관찰을 그 목표에만 연결하세요. 목표가 없어도 실수나 실패로 단정하지 말고, 목표 정보가 없다거나 의도를 모른다는 개발자 문구를 쓰지 마세요.
- 목표 달성, 강조 부족, 너무 빠른 말, 잘못된 발음, 자신감 부족, 낮은 유창성처럼 근거 없는 판정 문구를 쓰지 마세요.
- 발음 점수와 단어 크기를 원인과 결과로 설명하지 마세요.
- dB, Hz, 음절/초, F0, F1, F2, RMS, 내부 ID, held, fallback 같은 원시값·상태 코드를 쓰지 마세요.
- 비교 기준이 없으면 '말이 너무 빠릅니다', '발음이 부정확합니다', '자신감이 낮습니다'라고 쓰지 마세요.
- 두 어절의 세기 차이가 분명할 때만 어느 단어를 더 크게 말했는지 말하세요.
- 자연스러운 쉼을 결점으로 단정하지 마세요.
- '자신감 점수'나 임의의 속도 기준을 만들지 마세요.
- JSON만 출력.
스키마: {"feedbackText":string,"habits":string[],"clips":[{"start":number,"end":number,"label":string,"reason":string}]}`;

  const statedGoal = String(input.practiceGoal?.title || input.profile?.goal || input.goal || "").trim();
  const user = `프로필: ${input.profile?.age || "?"}세 직군=${input.profile?.job || ""} 상황=${input.profile?.situation} 모드=${input.practiceMode || ""}
목표: ${statedGoal || "(이번 회차에 저장된 연습 목표 없음. 실수로 단정하지 말 것)"}
질문: ${input.question || ""}
대본/기준: ${input.script || "(자유답변)"}
전사: ${input.transcript}
정렬: ${align}
측정: ${obs}
이전:
${prior || "(첫 세션)"}`;

  const res = await fetch(OPENAI_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.5,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`OpenAI chat ${res.status}: ${body.slice(0, 300)}`);
  }

  const data = await res.json();
  const parsed = JSON.parse(data.choices?.[0]?.message?.content || "{}");
  const clips = normalizeClips(parsed.clips, input.segments, input.words, input.observations);

  return {
    feedbackText:
      String(parsed.feedbackText || "").trim() || mockCoach(input).feedbackText,
    habits: Array.isArray(parsed.habits)
      ? parsed.habits.map((h) => String(h).trim()).filter(Boolean).slice(0, 4)
      : [],
    clips,
    mode: "live",
  };
}

function summarizeObs(observations) {
  if (!observations) return "(측정 없음)";
  const parts = [];
  const r = observations.rate;
  if (r?.status === "valid") {
    parts.push(`속도 ${r.syllablesPerSec} 음절/초 (${r.spokenSyllables}음절/${r.durationSec}s)`);
  }
  const s = observations.strength;
  if (s?.status === "valid") {
    parts.push(
      `강약 ` +
        (s.words || [])
          .filter((w) => w.status === "valid")
          .map((w) => `${w.surface}${w.relativeDb}dB`)
          .join("/")
    );
  }
  const f = observations.fluency;
  if (f?.status === "valid") {
    parts.push(`쉼 ${f.pauseCount}회 비율 ${f.pauseRatio}`);
  }
  if (observations.formants?.status === "deferred") {
    parts.push("모음 포먼트: 로컬 엔진 보류");
  }
  return parts.join("; ") || "(유효 측정 대기)";
}

function normalizeClips(clips, segments, words, observations) {
  const fromModel = [];
  if (Array.isArray(clips)) {
    for (const c of clips) {
      if (!c || typeof c !== "object") continue;
      const start = Number(c.start);
      const end = Number(c.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      if (end - start > 12) continue;
      fromModel.push({
        start: Math.max(0, start),
        end,
        label: String(c.label || "이 구간 듣기").slice(0, 40),
        reason: String(c.reason || "").slice(0, 120),
      });
      if (fromModel.length >= 3) break;
    }
  }
  if (fromModel.length) return fromModel;

  // Prefer strength word spans / pause spans
  const out = [];
  const sw = observations?.strength?.words || [];
  for (const w of sw) {
    if (w.status === "valid" && w.end > w.start) {
      out.push({
        start: w.start,
        end: w.end,
        label: `어절 「${w.surface}」`,
        reason: "이 단어 소리",
      });
    }
  }
  const pauses = observations?.fluency?.internalPauses || [];
  if (pauses[0]) {
    out.push({
      start: Math.max(0, pauses[0].start - 0.2),
      end: pauses[0].end + 0.2,
      label: "쉼 구간",
      reason: "잠깐 멈춘 부분",
    });
  }
  if (out.length) return out.slice(0, 3);
  return pickClipsFromSegments(segments, 2);
}

function pickClipsFromSegments(segments, n) {
  if (!segments?.length) return [];
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const picks = [];
  const last = sorted[sorted.length - 1];
  picks.push({
    start: last.start,
    end: last.end,
    label: "어미 구간",
    reason: "문장 종결",
  });
  if (n > 1 && sorted.length > 2) {
    const mid = sorted[Math.floor(sorted.length / 2)];
    picks.push({
      start: mid.start,
      end: mid.end,
      label: "중간 구간",
      reason: "전달 점검",
    });
  }
  return picks.slice(0, n);
}

function mockCoach(input) {
  const obs = input.observations || {};
  const habits = [];
  let feedbackText = "";

  const words = (obs.strength?.words || []).filter(
    (w) => w?.status === "valid" && Number.isFinite(w.relativeDb)
  );
  if (obs.strength?.status === "valid" && words.length >= 2) {
    habits.push("강약");
    const diff = words[0].relativeDb - words[1].relativeDb;
    if (Math.abs(diff) >= 3) {
      const louder = diff > 0 ? words[0] : words[1];
      const quieter = diff > 0 ? words[1] : words[0];
      feedbackText += `‘${quieter.surface}’보다 ‘${louder.surface}’${objectParticle(louder.surface)} 더 크게 말했어요. `;
    }
  }
  if (obs.fluency?.status === "valid") habits.push("쉼");
  if (obs.rate?.status === "valid") habits.push("속도 관찰");
  if (input.alignment?.mode === "read" && input.alignment.misses?.length) {
    habits.push("낭독");
    const misses = input.alignment.misses.map((m) => m.surface).filter(Boolean).slice(0, 3);
    if (misses.length) {
      const lastMiss = misses[misses.length - 1];
      feedbackText += `대본의 ‘${misses.join("’, ‘")}’${subjectParticle(lastMiss)} 들리지 않았어요. `;
    }
  }
  if (input.practiceMode === "free" || input.alignment?.mode === "free") {
    feedbackText += "이번엔 내 말로 답한 내용이에요. ";
  }
  if (!feedbackText) {
    feedbackText = "이번 녹음에서 확인된 내용으로 다음 연습을 이어가 볼게요. ";
  }
  const goal = String(input.practiceGoal?.title || "").trim();
  const reading = input.practiceMode !== "free" && input.alignment?.mode !== "free";
  if (goal) {
    feedbackText += `이번 연습은 ‘${goal}’예요. 다시 들을 때 그 연습이 어떻게 들렸는지 확인해 보세요. `;
  }
  feedbackText += reading
    ? "같은 문장을 다시 읽고, 다시 들을 때 세우고 싶은 말이 앞뒤보다 또렷한지 비교해 보세요."
    : "같은 질문에 한 번 더 답하고, 다시 들을 때 전하고 싶은 말이 또렷한지 비교해 보세요.";

  return {
    feedbackText: feedbackText.trim(),
    habits: habits.slice(0, 4),
    clips: normalizeClips(null, input.segments, input.words, input.observations),
    mode: "fallback",
  };
}
