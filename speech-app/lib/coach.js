/**
 * Coaching feedback via LLM (OpenAI Chat Completions) or structured mock.
 * Provider is swappable: implement generateFeedback() against the same result shape.
 */

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";

/**
 * @returns {boolean}
 */
export function hasLiveLlm() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/**
 * @typedef {{ start: number, end: number, label: string, reason: string }} ClipSpec
 * @typedef {{
 *   feedbackText: string,
 *   habits: string[],
 *   clips: ClipSpec[],
 *   nextScript: string,
 *   mode: "live" | "fallback"
 * }} CoachResult
 */

/**
 * @param {{
 *   profile: { age: string, job: string, situation: string },
 *   script: string,
 *   transcript: string,
 *   segments?: Array<{ start: number, end: number, text: string }>,
 *   habitSummary?: string,
 *   recentTurns?: Array<{ habits: string[], feedbackText: string }>,
 *   scriptPool: string[]
 * }} input
 * @returns {Promise<CoachResult>}
 */
export async function generateFeedback(input) {
  if (!hasLiveLlm()) {
    return mockCoach(input);
  }

  try {
    const result = await liveCoach(input);
    return result;
  } catch (err) {
    console.error("[coach] live failed, using fallback", err);
    return mockCoach(input);
  }
}

/**
 * @param {Parameters<typeof generateFeedback>[0]} input
 */
async function liveCoach(input) {
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const segmentsJson = JSON.stringify(input.segments || [], null, 0).slice(0, 4000);
  const prior = [
    input.habitSummary ? `누적 습관 요약: ${input.habitSummary}` : "",
    ...(input.recentTurns || []).slice(-3).map(
      (t, i) => `이전#${i + 1}: 습관=${(t.habits || []).join(", ")}; 피드백=${(t.feedbackText || "").slice(0, 180)}`
    ),
  ]
    .filter(Boolean)
    .join("\n");

  const system = `당신은 한국어 면접·발표 스피치 코치입니다.
목표: 단순 발음 점수가 아니라 직군에 맞는 인상(신뢰/친근 등)을 돕는 피드백.
규칙:
- 한국어로 2~4문장 피드백.
- 이전 습관이 있으면 개선/잔존을 짧게 언급.
- JSON만 출력 (markdown 금지).
스키마:
{
  "feedbackText": string,
  "habits": string[] (짧은 습관 태그 1~4개, 예: "어미 상승", "어두 뭉개짐"),
  "clips": [{"start": number, "end": number, "label": string, "reason": string}] (0~3개, 초 단위, transcript segments 기반),
  "nextScriptHint": string (다음 연습용 한 문장 대사 제안, 상황 맞춤)
}`;

  const user = `프로필: ${input.profile.age}세, 직군=${input.profile.job}, 상황=${input.profile.situation}
제공 대사: ${input.script}
STT 전사: ${input.transcript}
세그먼트(초): ${segmentsJson}
이전 맥락:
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
  const raw = data.choices?.[0]?.message?.content || "{}";
  const parsed = JSON.parse(raw);

  const clips = normalizeClips(parsed.clips, input.segments);
  const nextFromPool = pickNextScript(input.scriptPool, input.script);
  const nextScript =
    typeof parsed.nextScriptHint === "string" && parsed.nextScriptHint.trim().length > 12
      ? parsed.nextScriptHint.trim()
      : nextFromPool;

  return {
    feedbackText: String(parsed.feedbackText || "").trim() || mockCoach(input).feedbackText,
    habits: Array.isArray(parsed.habits)
      ? parsed.habits.map((h) => String(h).trim()).filter(Boolean).slice(0, 4)
      : [],
    clips,
    nextScript,
    mode: "live",
  };
}

/**
 * @param {unknown} clips
 * @param {Array<{ start: number, end: number, text: string }>|undefined} segments
 * @returns {import('./coach.js').ClipSpec[]}
 */
function normalizeClips(clips, segments) {
  if (!Array.isArray(clips)) return pickClipsFromSegments(segments, 2);
  const out = [];
  for (const c of clips) {
    if (!c || typeof c !== "object") continue;
    const start = Number(c.start);
    const end = Number(c.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (end - start > 12) continue;
    out.push({
      start: Math.max(0, start),
      end,
      label: String(c.label || "피드백 구간").slice(0, 40),
      reason: String(c.reason || "").slice(0, 120),
    });
    if (out.length >= 3) break;
  }
  return out.length ? out : pickClipsFromSegments(segments, 2);
}

/**
 * @param {Array<{ start: number, end: number, text: string }>|undefined} segments
 * @param {number} n
 */
function pickClipsFromSegments(segments, n) {
  if (!segments?.length) return [];
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const picks = [];
  if (sorted.length === 1) {
    picks.push({
      start: sorted[0].start,
      end: sorted[0].end,
      label: "전체 구간",
      reason: "전사 구간",
    });
    return picks;
  }
  // Prefer last segment (어미) and a mid segment.
  const last = sorted[sorted.length - 1];
  picks.push({
    start: last.start,
    end: last.end,
    label: "어미 구간",
    reason: "문장 종결 인상",
  });
  if (n > 1 && sorted.length > 2) {
    const mid = sorted[Math.floor(sorted.length / 2)];
    picks.push({
      start: mid.start,
      end: mid.end,
      label: "중간 전달 구간",
      reason: "끊김·조음 점검",
    });
  }
  return picks.slice(0, n);
}

/**
 * @param {Parameters<typeof generateFeedback>[0]} input
 * @returns {CoachResult}
 */
function mockCoach(input) {
  const habitsPool = [
    ["어미 상승", "종결 불안정"],
    ["단어 끊김", "호흡 짧음"],
    ["어두 뭉개짐", "자음 약화"],
    ["말끝 흐림", "에너지 하락"],
  ];
  const idx = (input.recentTurns?.length || 0) % habitsPool.length;
  const habits = habitsPool[idx];

  const priorNote = input.habitSummary
    ? `이전 기록(${input.habitSummary})을 보면 `
    : "";

  const feedbacks = [
    `${priorNote}어미가 살짝 올라가 미성숙·불안정한 인상이 날 수 있어요. ${input.profile.job} ${input.profile.situation}에서는 문장 끝을 안정적으로 내리면 신뢰감이 살아납니다.`,
    `${priorNote}전달력은 좋아요. 다만 단어가 짧게 끊기는 구간이 있습니다. 호흡을 한 박 더 이어 주면 자연스러워집니다.`,
    `${priorNote}종결 톤은 이전보다 의식한 흔적이 보입니다. 어두 자음이 뭉개지지 않게 앞쪽에서 또렷이 내보세요.`,
    `${priorNote}말끝이 흐려지면 전문성이 약해 들릴 수 있어요. 마지막 음절까지 에너지를 유지해 보세요.`,
  ];

  const clips = pickClipsFromSegments(input.segments, 2).map((c, i) => ({
    ...c,
    label: i === 0 ? `피드백 구간 · ${habits[0]}` : c.label,
    reason: habits[i] || c.reason,
  }));

  return {
    feedbackText: feedbacks[idx],
    habits,
    clips,
    nextScript: pickNextScript(input.scriptPool, input.script),
    mode: "fallback",
  };
}

/**
 * @param {string[]} pool
 * @param {string} current
 */
function pickNextScript(pool, current) {
  if (!pool?.length) {
    return "갈등이 생길 때는 먼저 상대의 목표를 확인한 뒤, 공통 지표를 정해 합의점을 찾습니다.";
  }
  const others = pool.filter((s) => s !== current);
  if (!others.length) return pool[0];
  return others[Math.floor(Math.random() * others.length)] || pool[0];
}
