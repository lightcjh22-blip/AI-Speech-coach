/**
 * Coaching feedback via OpenAI GPT — or structured mock when OPENAI_API_KEY unset.
 * Receives verified measures only; never invents confidence scores or arbitrary speed norms.
 */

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
export async function generateFeedback(input) {
  if (!hasLiveLlm()) return mockCoach(input);
  try {
    return await liveCoach(input);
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
- 한국어 2~4문장. 비교 가능한 변화 하나 + 다음 행동 하나.
- 검증된 수치만 인용. '자신감 85점'·임의 기준 속도 금지.
- 첫 회차·비교 근거 없으면 현재 관찰 하나로.
- JSON만 출력.
스키마: {"feedbackText":string,"habits":string[],"clips":[{"start":number,"end":number,"label":string,"reason":string}]}`;

  const user = `프로필: ${input.profile?.age || "?"}세 직군=${input.profile?.job || ""} 상황=${input.profile?.situation} 모드=${input.practiceMode || ""}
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
        reason: `상대 ${w.relativeDb} dB`,
      });
    }
  }
  const pauses = observations?.fluency?.internalPauses || [];
  if (pauses[0]) {
    out.push({
      start: Math.max(0, pauses[0].start - 0.2),
      end: pauses[0].end + 0.2,
      label: "쉼 구간",
      reason: `${pauses[0].duration}초 쉼`,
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

  if (obs.rate?.status === "valid") {
    habits.push("속도 관찰");
    feedbackText += `이번 발화 속도는 약 ${obs.rate.syllablesPerSec} 음절/초로 측정됐어요. `;
  }
  if (obs.strength?.status === "valid") {
    habits.push("강약");
    const ws = (obs.strength.words || []).filter((w) => w.status === "valid");
    if (ws.length >= 2) {
      feedbackText += `같은 녹음에서 「${ws[0].surface}」(${ws[0].relativeDb} dB)와 「${ws[1].surface}」(${ws[1].relativeDb} dB) 상대 세기를 비교해 보세요. `;
    }
  }
  if (obs.fluency?.status === "valid") {
    habits.push("쉼");
    feedbackText += `내부 쉼 ${obs.fluency.pauseCount}회(비율 ${obs.fluency.pauseRatio})가 확인됐습니다. 쉼이 늘었다는 사실만으로 유창성 악화로 단정하지 않습니다. `;
  }
  if (input.alignment?.mode === "read" && input.alignment.matchRate != null) {
    habits.push("낭독 일치");
    feedbackText += `대본 일치율 ${(input.alignment.matchRate * 100).toFixed(0)}%. `;
    if (input.alignment.misses?.length) {
      feedbackText += `누락 후보: ${input.alignment.misses.map((m) => m.surface).join(", ")}. `;
    }
  }
  if (input.alignment?.mode === "free") {
    feedbackText += "자유답변 모드라 예시 대본 누락 판정은 하지 않았습니다. ";
  }
  if (obs.formants?.status === "deferred") {
    feedbackText += "모음 F1·F2 로컬 측정은 Praat 미설치로 보류 중입니다. ";
  }
  if (!feedbackText) {
    feedbackText =
      "측정 카드와 전사를 확인해 주세요. 다음 대본으로 이어가며 속도·쉼·강약 근거를 쌓아 보세요.";
  }
  feedbackText += "다음엔 한 호흡으로 행동 문장만 또렷이 말해 보세요.";

  if (input.habitSummary) {
    feedbackText = `이전 기록(${input.habitSummary})을 참고해 볼게요. ` + feedbackText;
  }

  return {
    feedbackText,
    habits: habits.slice(0, 4),
    clips: normalizeClips(null, input.segments, input.words, input.observations),
    mode: "fallback",
  };
}
