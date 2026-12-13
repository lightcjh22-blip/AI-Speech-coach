/**
 * Feedback cards, ETRI clarity unlock, and source-note hiding.
 * Profile cases are added in the profile change unit.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeAxes, isValidEtriEvidence } from "../lib/axes.js";
import { buildTakeFeedback, containsRawJargon, formatChatClock, formatChatDate, formatRecordingWhen, seoulDayKey } from "../lib/takeFeedback.js";
import { generateFeedback } from "../lib/coach.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

let passed = 0;
function check(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      return result
        .then(() => {
          passed++;
          console.log("ok —", name);
        })
        .catch((err) => {
          console.error("FAIL —", name, err.message);
          process.exitCode = 1;
        });
    }
    passed++;
    console.log("ok —", name);
  } catch (err) {
    console.error("FAIL —", name, err.message);
    process.exitCode = 1;
  }
}

function readingTake(overrides = {}) {
  return {
    id: "take_read1",
    createdAt: "2026-12-12T01:00:00.000Z",
    status: "complete",
    practiceMode: "read",
    scriptText: "예약을 변경해 주세요.",
    contentHash: "hash-read-1",
    etri: { status: "valid", rawScore: 3.4, scale: "vendor_raw_1_to_5" },
    observations: {},
    ...overrides,
  };
}

function vowelTake(id, vowel, hash) {
  return {
    id,
    contentHash: hash,
    status: "complete",
    practiceMode: "read",
    observations: {
      formants: {
        vowels: [{ status: "valid", vowel, f1: 500, f2: 1500, approximate: false }],
      },
    },
  };
}

check("valid scripted ETRI score unlocks clarity without vowel badge", () => {
  const axes = computeAxes([readingTake()]);
  assert.equal(axes.axes.clarity.unlocked, true);
  assert.equal(axes.axes.clarity.badge, null);
  assert.equal(axes.axes.clarity.etriLatest.rawScore, 3.4);
  assert.match(axes.axes.clarity.hint, /최근 대본 읽기 발음평가: 3\.4\/5점/);
  assert.match(axes.axes.clarity.hint, /이 점수는 해당 대본을 읽은 결과예요/);
  assert.equal(axes.label, "분석 가능한 항목 1개 / 5개");
  assert.equal(axes.axes.clarity.score, null);
});

check("low valid ETRI score still unlocks clarity", () => {
  const axes = computeAxes([readingTake({ etri: { status: "valid", rawScore: 1 } })]);
  assert.equal(axes.axes.clarity.unlocked, true);
  assert.equal(axes.axes.clarity.etriLatest.rawScore, 1);
});

check("free, failed, mock, and held ETRI do not unlock clarity", () => {
  const cases = [
    readingTake({
      id: "free",
      practiceMode: "free",
      etri: { status: "skipped", rawScore: null },
    }),
    readingTake({ id: "fail", status: "failed" }),
    readingTake({
      id: "mock",
      transcriptIsMock: true,
      sttProvider: "mock",
      sttMode: "fallback",
    }),
    readingTake({
      id: "held",
      etri: { status: "held", rawScore: null, reason: "timeout" },
    }),
    readingTake({
      id: "badscore",
      etri: { status: "valid", rawScore: "nope" },
    }),
  ];
  for (const take of cases) {
    assert.equal(isValidEtriEvidence(take), false, take.id);
    const axes = computeAxes([take]);
    assert.equal(axes.axes.clarity.unlocked, false, take.id);
  }
  const emptyHint = computeAxes([]).axes.clarity.hint;
  assert.equal(emptyHint, "예시 답변을 소리 내어 읽으면 발음 평가를 받을 수 있어요.");
});

check("same file hash counts one ETRI result", () => {
  const axes = computeAxes([
    readingTake({ id: "a", contentHash: "same" }),
    readingTake({ id: "b", contentHash: "same", createdAt: "2026-12-12T02:00:00.000Z" }),
  ]);
  assert.equal(axes.axes.clarity.etriCount, 1);
});

check("existing vowel unlock path and other axes stay the same", () => {
  const vowelAxes = computeAxes([
    vowelTake("v1", "ㅏ", "h1"),
    vowelTake("v2", "ㅏ", "h2"),
    vowelTake("v3", "ㅣ", "h3"),
    vowelTake("v4", "ㅣ", "h4"),
  ]);
  assert.equal(vowelAxes.axes.clarity.unlocked, true);
  assert.equal(vowelAxes.axes.clarity.badge, "모음 분석 열림");
  assert.equal(vowelAxes.axes.clarity.hint, "여러 녹음에서 같은 모음을 비교할 수 있어요.");

  const other = computeAxes([
    {
      id: "o1",
      contentHash: "ox",
      observations: {
        rate: { status: "valid", spokenSyllables: 12, syllablesPerSec: 4 },
        strength: {
          status: "valid",
          words: [
            { surface: "예약", status: "valid", relativeDb: 4, start: 0.2, end: 0.6 },
            { surface: "변경", status: "valid", relativeDb: -1, start: 0.8, end: 1.2 },
          ],
        },
        fluency: { status: "valid", pauseCount: 1, pauseRatio: 0.1 },
      },
    },
  ]);
  assert.equal(other.axes.rate.unlocked, true);
  assert.equal(other.axes.strength.unlocked, true);
  assert.equal(other.axes.fluency.unlocked, true);
  assert.equal(other.axes.impression.unlocked, false);
  assert.equal(other.axes.impression.preparing, true);
  assert.equal(other.axes.clarity.unlocked, false);
});

check("practice card copy uses observations and hides raw measures", () => {
  const fb = buildTakeFeedback({
    id: "take_hidden",
    createdAt: "2026-12-12T01:30:00.000Z",
    status: "complete",
    practiceMode: "read",
    scriptText: "예약을 변경해 주세요.",
    transcript: "예약을 변경해 주세요",
    etri: { status: "valid", rawScore: 2 },
    alignment: { mode: "read", matchRate: 0.9, misses: [] },
    observations: {
      rate: { status: "valid", syllablesPerSec: 4.2 },
      strength: {
        status: "valid",
        words: [
          { surface: "예약", status: "valid", relativeDb: -2, start: 0.4, end: 0.8 },
          { surface: "변경", status: "valid", relativeDb: 3.5, start: 1.0, end: 1.5 },
        ],
      },
      fluency: {
        status: "valid",
        internalPauses: [{ start: 0.85, end: 1.0, duration: 0.15 }],
      },
      pitch: { status: "valid", f0: { mean: 180 } },
    },
  });
  assert.equal(fb.title, "이번 대본 읽기");
  assert.ok(fb.observations.some((line) => line.includes("‘예약’보다 ‘변경’을 더 크게")));
  assert.equal(fb.pronunciation.text.includes("2/5점"), true);
  assert.ok(fb.listens.some((item) => item.label === "잠깐 멈춘 부분 듣기"));
  assert.ok(fb.listens.some((item) => item.kind === "words" && item.spans?.length === 2));
  assert.equal(fb.listens.filter((item) => item.kind === "words").length, 1);
  assert.match(fb.nextAction, /같은 문장/);
  assert.ok(fb.listenFor);
  assert.equal(String(fb.whyItMatters || "").includes("목표에 적혀 있지 않아요"), false);
  assert.equal(String(fb.whyItMatters || "").includes("잘못했다고 보지 않아요"), false);
  assert.equal(fb.observations.some((line) => line.includes("말한 내용을 확인할 수 있어요")), false);
  assert.equal(/점수|\/5/.test(fb.observations.join(" ")), false);
  assert.equal(/크게|강약|예약|변경/.test(fb.pronunciation.text), false);
  const blob = JSON.stringify(fb);
  assert.equal(blob.includes("take_hidden"), false);
  assert.equal(containsRawJargon(blob), false);
  assert.equal(/dB|음절\/초|Hz|F0|held|fallback/.test(blob), false);
});

check("scripted read with a goal connects the observation to that goal", () => {
  const fb = buildTakeFeedback({
    practiceMode: "read",
    goal: "핵심 단어를 또렷하게",
    scriptText: "예약을 변경해 주세요.",
    etri: { status: "valid", rawScore: 2 },
    observations: {
      strength: {
        status: "valid",
        words: [
          { surface: "예약", status: "valid", relativeDb: -2, start: 0.4, end: 0.8 },
          { surface: "변경", status: "valid", relativeDb: 3.5, start: 1.0, end: 1.5 },
        ],
      },
    },
  });
  assert.equal(fb.observations[0], "‘예약’보다 ‘변경’을 더 크게 말했어요.");
  assert.equal(fb.goal, null);
  assert.equal(String(fb.whyItMatters || "").includes("핵심 단어를 또렷하게"), false);
  assert.match(fb.nextAction, /같은 문장/);
  assert.match(fb.listenFor, /이어지는지/);
  assert.equal(fb.pronunciation.text.includes("크게"), false);
  assert.equal(fb.whyItMatters.includes("2/5"), false);
});

check("free answer with unknown goal is not judged as a mistake", () => {
  const fb = buildTakeFeedback({
    practiceMode: "free",
    goal: "차분하고 신뢰감 있게",
    question: "지원 동기는?",
    transcript: "고객 문의를 먼저 정리했습니다.",
    observations: {
      strength: {
        status: "valid",
        words: [
          { surface: "고객", status: "valid", relativeDb: -1, start: 0.2, end: 0.6 },
          { surface: "문의", status: "valid", relativeDb: 4, start: 0.7, end: 1.1 },
        ],
      },
      fluency: { status: "valid", internalPauses: [] },
    },
  });
  assert.equal(fb.goal, null);
  assert.equal(String(fb.whyItMatters || "").includes("차분하고 신뢰감 있게"), false);
  assert.equal(/잘못|실수했|틀렸|실수로 보지/.test(`${fb.whyItMatters} ${fb.observations.join(" ")}`), false);
  assert.match(fb.nextAction, /같은 질문/);
  assert.match(fb.listenFor, /다시 들을 때/);
  assert.equal(fb.observations[0], "‘고객’보다 ‘문의’를 더 크게 말했어요.");
});

check("louder word ending in a vowel uses 를", () => {
  const fb = buildTakeFeedback({
    practiceMode: "free",
    question: "지원 동기는?",
    transcript: "사과를 먼저 꺼냈습니다.",
    observations: {
      strength: {
        status: "valid",
        words: [
          { surface: "먼저", status: "valid", relativeDb: -1, start: 0.2, end: 0.6 },
          { surface: "사과", status: "valid", relativeDb: 4, start: 0.7, end: 1.1 },
        ],
      },
    },
  });
  assert.equal(fb.observations[0], "‘먼저’보다 ‘사과’를 더 크게 말했어요.");
  assert.equal(fb.observations[0].includes("‘사과’을"), false);
});

check("small strength gap does not claim one word was louder", () => {
  const fb = buildTakeFeedback({
    practiceMode: "read",
    scriptText: "예약 변경",
    observations: {
      strength: {
        status: "valid",
        words: [
          { surface: "예약", status: "valid", relativeDb: 0.4, start: 0.2, end: 0.5 },
          { surface: "변경", status: "valid", relativeDb: 0.8, start: 0.7, end: 1.0 },
        ],
      },
    },
  });
  assert.equal(fb.observations.some((line) => line.includes("더 크게")), false);
});

check("mock and failed pronunciation stay user-facing", () => {
  const mock = buildTakeFeedback({
    practiceMode: "read",
    transcriptIsMock: true,
    sttProvider: "mock",
    sttMode: "fallback",
    etri: { status: "valid", rawScore: 4 },
  });
  assert.ok(mock.notes.some((n) => n.includes("실제 음성을 분석한 결과가 아니어서")));
  assert.equal(mock.pronunciation, null);

  const missed = buildTakeFeedback({
    practiceMode: "read",
    scriptText: "안녕하세요",
    etri: { status: "held", reason: "ETRI HTTP 500" },
  });
  assert.match(missed.pronunciation.text, /발음평가 서비스에서 오류/);
  assert.match(missed.pronunciation.text, /발음이 나쁘다는 뜻은 아니며/);

  const free = buildTakeFeedback({
    practiceMode: "free",
    question: "지원 동기는?",
    etri: { status: "skipped", reason: "자유답변" },
  });
  assert.equal(free.title, "이번 면접 답변");
  assert.equal(free.pronunciation, null);
  assert.equal(free.notes.some((n) => n.includes("실패") || n.includes("낮은")), false);
});

check("restored history titles use recording time, not take id", () => {
  const fb = buildTakeFeedback(readingTake(), { restored: true });
  assert.equal(fb.title.includes("take_"), false);
  assert.match(fb.title, /대본 읽기/);
  assert.ok(fb.when);
});

const mockCoach = await generateFeedback({
  practiceMode: "read",
  script: "예약 변경",
  transcript: "예약 변경",
  observations: {
    rate: { status: "valid", syllablesPerSec: 5.1 },
    strength: {
      status: "valid",
      words: [
        { surface: "예약", status: "valid", relativeDb: 4, start: 0.1, end: 0.4 },
        { surface: "변경", status: "valid", relativeDb: 0.2, start: 0.6, end: 0.9 },
      ],
    },
    fluency: { status: "valid", pauseCount: 1, pauseRatio: 0.2 },
  },
  alignment: { mode: "read", matchRate: 1, misses: [] },
});

check("default coaching does not repeat raw measurement units", () => {
  assert.equal(containsRawJargon(mockCoach.feedbackText), false);
  assert.equal(/dB|음절\/초|Hz|F0|일치율/.test(mockCoach.feedbackText), false);
});

const coachedRead = await generateFeedback({
  practiceMode: "read",
  profile: { goal: "핵심 단어를 또렷하게" },
  script: "예약 변경",
  transcript: "예약 변경",
  observations: {
    strength: {
      status: "valid",
      words: [
        { surface: "예약", status: "valid", relativeDb: -2, start: 0.1, end: 0.4 },
        { surface: "변경", status: "valid", relativeDb: 3.5, start: 0.6, end: 0.9 },
      ],
    },
  },
  alignment: { mode: "read", matchRate: 1, misses: [] },
});

const coachedFree = await generateFeedback({
  practiceMode: "free",
  profile: { goal: "차분하고 신뢰감 있게" },
  question: "지원 동기는?",
  transcript: "고객 문의를 먼저 정리했습니다.",
  observations: {
    strength: {
      status: "valid",
      words: [
        { surface: "고객", status: "valid", relativeDb: -1, start: 0.2, end: 0.6 },
        { surface: "문의", status: "valid", relativeDb: 4, start: 0.7, end: 1.1 },
      ],
    },
  },
  alignment: { mode: "free", misses: [] },
});

check("mock coaching keeps observation, reason, next change, and comparison", () => {
  const text = coachedRead.feedbackText;
  assert.match(text, /‘예약’보다 ‘변경’을 더 크게/);
  assert.match(text, /같은 문장을 다시/);
  assert.match(text, /다시 들을 때/);
  assert.equal(/점수|\/5|크게 말해서|강약 때문|목표에 적혀 있지|잘못했다고 보지|목표 정보가 없/.test(text), false);
  assert.equal(text.includes("핵심 단어를 또렷하게"), false);
  assert.equal(coachedFree.feedbackText.includes("차분하고 신뢰감 있게"), false);
  assert.match(coachedFree.feedbackText, /‘문의’를 더 크게/);
  assert.equal(coachedFree.feedbackText.includes("‘문의’을"), false);
  assert.equal(/실수했|틀렸|잘못했다고|실수로 보지/.test(coachedFree.feedbackText), false);
  assert.match(coachedFree.feedbackText, /같은 질문/);
});

check("chat date and message times stay separate from recording time", () => {
  const sent = "2026-12-11T15:40:00.000Z";
  const replied = "2026-12-12T00:10:00.000Z";
  const recorded = "2026-12-11T15:41:00.000Z";
  assert.equal(seoulDayKey(sent), "2026-12-12");
  assert.equal(seoulDayKey(replied), "2026-12-12");
  assert.notEqual(seoulDayKey("2026-12-11T14:50:00.000Z"), seoulDayKey(sent));
  assert.match(formatChatDate(sent), /12월 12일/);
  assert.equal(formatChatClock(sent), "00:40");
  assert.equal(formatChatClock(replied), "09:10");
  assert.match(formatRecordingWhen(recorded), /12월 12일/);
  assert.match(formatRecordingWhen(recorded), /00:41/);
  assert.notEqual(formatChatClock(sent), formatRecordingWhen(recorded));

  const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  assert.equal(app.includes("chat-date"), true);
  assert.equal(app.includes("보낸 시간"), true);
  assert.equal(app.includes("답한 시간"), true);
  assert.equal(app.includes("녹음 시간"), true);
  assert.ok(app.indexOf("function ensureDateSeparator") < app.indexOf("function appendMessage"));
});

check("practice card shows readable source disclosure without internal search diagnostics", () => {
  const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  assert.equal(app.includes("검색 miss"), false);
  assert.equal(app.includes("사례 ${"), false);
  const promptFn = app.slice(app.indexOf("function practiceGoalHtml"), app.indexOf("function syncJobHiddenFields"));
  assert.equal(promptFn.includes("sourceText"), true);
  assert.equal(promptFn.includes("예시 출처"), true);
  assert.equal(promptFn.includes("이번 연습"), true);
  assert.equal(promptFn.includes("예시 음성 듣기"), true);
  assert.equal(promptFn.includes("참고 발화 듣기"), false);
  assert.equal(promptFn.includes("다음 대본"), false);
  assert.equal(app.includes("회차 ${"), false);
  assert.equal(app.includes("음절/초"), false);
  assert.equal(app.includes("/5축 열림"), false);
  const cardFn = app.slice(app.indexOf("function renderFeedbackCard"), app.indexOf("async function loadHistoryIntoChat"));
  assert.ok(cardFn.indexOf("이번에 관찰한 점") < cardFn.indexOf("이 연습에서 중요한 이유"));
  assert.ok(cardFn.indexOf("이 연습에서 중요한 이유") < cardFn.indexOf("다음 연습"));
  assert.ok(cardFn.indexOf("다음 연습") < cardFn.indexOf("비교할 때 들을 점"));
  const page = fs.readFileSync(path.join(ROOT, "app", "page.js"), "utf8");
  assert.equal(page.includes("/5축 열림"), false);
  assert.ok(page.includes("분석 가능한 항목 0개 / 5개"));
});

const profileDir = fs.mkdtempSync(path.join(ROOT, "data", "profile-test-"));
process.env.SPEECH_DATA_DIR = profileDir;
const { upsertUser, appendTake, updateTakeInPlace, listHistory } = await import("../lib/store.js");
const {
  buildSpeakingProfile,
  selectRecentValidTakes,
  explainSpeakingProfile,
} = await import("../lib/speakingProfile.js");

function baseTake(id, extra = {}) {
  return {
    id,
    status: "complete",
    practiceMode: "read",
    scriptText: "예약을 변경해 주세요.",
    contentHash: `hash-${id}`,
    wavPath: `/tmp/${id}.wav`,
    transcript: "예약을 변경해 주세요",
    sttProvider: "elevenlabs",
    sttMode: "live",
    observations: {
      rate: { status: "valid", spokenSyllables: 10, syllablesPerSec: 4 },
      fluency: { status: "valid", pauseCount: 0, pauseRatio: 0, internalPauses: [] },
    },
    etri: { status: "held", rawScore: null },
    ...extra,
  };
}

check("profile with 0 recordings asks for a first practice", () => {
  const profile = buildSpeakingProfile([]);
  assert.equal(profile.recordingCount, 0);
  assert.equal(profile.basisLabel, "첫 연습 안내");
  assert.match(profile.observation, /아직 반영할 녹음이 없어요/);
  assert.deepEqual(profile.listenTakeIds, []);
});

check("profile labels 1 and 10 recordings, and drops the oldest at 11", () => {
  const one = buildSpeakingProfile([baseTake("t1")]);
  assert.equal(one.recordingCount, 1);
  assert.equal(one.basisLabel, "현재 녹음 1건 기준");

  const ten = Array.from({ length: 10 }, (_, i) =>
    baseTake(`t${i}`, { createdAt: `2026-12-01T00:00:${String(i).padStart(2, "0")}.000Z` })
  );
  const tenProfile = buildSpeakingProfile(ten);
  assert.equal(tenProfile.recordingCount, 10);
  assert.equal(tenProfile.basisLabel, "최근 녹음 10건 기준");

  const eleven = [
    ...ten,
    baseTake("t10", { createdAt: "2026-12-01T00:01:00.000Z" }),
  ];
  const elevenProfile = buildSpeakingProfile(eleven);
  assert.equal(elevenProfile.recordingCount, 10);
  assert.equal(elevenProfile.basisLabel, "최근 녹음 10건 기준");
  assert.equal(elevenProfile.selectedTakeIds.includes("t0"), false);
  assert.equal(elevenProfile.selectedTakeIds.includes("t10"), true);
  assert.deepEqual(elevenProfile.records.map(t=>t.id), elevenProfile.selectedTakeIds);
  assert.equal(elevenProfile.updatedAt, "2026-12-01T00:01:00.000Z");
  assert.equal(elevenProfile.radarEvidence.length, 5);
  assert.equal(elevenProfile.radarEvidence.find(axis=>axis.id==='rate').takeIds.length, 10);
  assert.equal(elevenProfile.radarEvidence.find(axis=>axis.id==='clarity').takeIds.length, 0);
  for (const axis of elevenProfile.radarEvidence) {
    assert.ok(axis.takeIds.every(id=>elevenProfile.selectedTakeIds.includes(id)));
    assert.equal(new Set(axis.takeIds).size, axis.takeIds.length);
  }
});

check("profile uses more than the five restored history cards", () => {
  const takes = Array.from({ length: 7 }, (_, i) =>
    baseTake(`h${i}`, { createdAt: `2026-12-02T00:00:0${i}.000Z` })
  );
  const profile = buildSpeakingProfile(takes);
  assert.equal(profile.recordingCount, 7);
  assert.equal(profile.basisLabel, "현재 녹음 7건 기준");
  assert.equal(profile.selectedTakeIds.length, 7);
});

check("duplicates, reanalysis identity, failed, and mock takes stay out of the window", () => {
  const takes = [
    baseTake("dup-a", { contentHash: "same-file", createdAt: "2026-12-03T00:00:01.000Z" }),
    baseTake("dup-b", { contentHash: "same-file", createdAt: "2026-12-03T00:00:02.000Z" }),
    baseTake("failed", { status: "failed", createdAt: "2026-12-03T00:00:03.000Z" }),
    baseTake("mock", {
      transcriptIsMock: true,
      sttProvider: "mock",
      sttMode: "fallback",
      createdAt: "2026-12-03T00:00:04.000Z",
    }),
    baseTake("kept", { createdAt: "2026-12-03T00:00:05.000Z" }),
  ];
  const selected = selectRecentValidTakes(takes);
  assert.deepEqual(
    selected.map((t) => t.id),
    ["kept", "dup-b"]
  );
});

check("mixed free answers are not averaged into pronunciation", () => {
  const takes = [
    ...Array.from({ length: 8 }, (_, i) =>
      baseTake(`free${i}`, {
        practiceMode: "free",
        scriptText: "",
        etri: { status: "skipped", rawScore: null },
        createdAt: `2026-12-04T00:00:0${i}.000Z`,
      })
    ),
    baseTake("read-a", {
      createdAt: "2026-12-04T00:01:00.000Z",
      etri: { status: "valid", rawScore: 2 },
    }),
    baseTake("read-b", {
      createdAt: "2026-12-04T00:02:00.000Z",
      etri: { status: "valid", rawScore: 4 },
    }),
  ];
  const profile = buildSpeakingProfile(takes);
  const pronunciation = profile.items.find((item) => item.id === "pronunciation");
  assert.equal(profile.recordingCount, 10);
  assert.equal(pronunciation.count, 2);
  assert.equal(pronunciation.basis, "대본 읽기 2건 기준");
  assert.equal(profile.items.find((item) => item.id === "vowels").label, "모음 비교");
  assert.equal(profile.items.find((item) => item.id === "impression").basis, "준비 중");
});

check("profile window does not relock axes opened by older takes", () => {
  const takes = [
    baseTake("old-rate", {
      createdAt: "2026-12-05T00:00:00.000Z",
      observations: {
        rate: { status: "valid", spokenSyllables: 8, syllablesPerSec: 3 },
      },
      etri: { status: "valid", rawScore: 3 },
    }),
    ...Array.from({ length: 10 }, (_, i) =>
      baseTake(`new${i}`, {
        createdAt: `2026-12-05T01:00:${String(i).padStart(2, "0")}.000Z`,
        observations: {},
        etri: { status: "held", rawScore: null },
      })
    ),
  ];
  const profile = buildSpeakingProfile(takes);
  assert.equal(profile.selectedTakeIds.includes("old-rate"), false);
  const axes = computeAxes(takes);
  assert.equal(axes.axes.rate.unlocked, true);
  assert.equal(axes.axes.clarity.unlocked, true);
});

await check("stored profile matches after rewrite and stays inside one user", async () => {
  await upsertUser("u_profile_a", { age: "24", job: "기획", situation: "면접" });
  await upsertUser("u_profile_b", { age: "24", job: "기획", situation: "면접" });
  for (let i = 0; i < 6; i++) {
    await appendTake("u_profile_a", baseTake(`a${i}`, { contentHash: `a-hash-${i}` }));
  }
  await appendTake(
    "u_profile_b",
    baseTake("b0", {
      contentHash: "b-hash",
      sentAt: "2026-12-11T15:40:00.000Z",
      repliedAt: "2026-12-12T00:10:00.000Z",
    })
  );
  await appendTake(
    "u_profile_a",
    baseTake("a-mock", {
      contentHash: "a-mock",
      transcriptIsMock: true,
      sttProvider: "mock",
      sttMode: "fallback",
    })
  );
  await appendTake("u_profile_a", baseTake("a-fail", { status: "failed", contentHash: "a-fail" }));

  const before = await listHistory("u_profile_a");
  const other = await listHistory("u_profile_b");
  assert.equal(before.speakingProfile.recordingCount, 6);
  assert.equal(other.speakingProfile.recordingCount, 1);
  assert.equal(other.takes[0].sentAt, "2026-12-11T15:40:00.000Z");
  assert.equal(other.takes[0].repliedAt, "2026-12-12T00:10:00.000Z");
  assert.ok(other.takes[0].createdAt);
  assert.notEqual(other.takes[0].sentAt, other.takes[0].createdAt);
  assert.equal(other.speakingProfile.selectedTakeIds.includes("a0"), false);
  assert.equal(before.speakingProfile.selectedTakeIds.some((id) => id.startsWith("b")), false);

  const target = before.takes.find((t) => t.id === "a0" || t.contentHash === "a-hash-0");
  assert.ok(target);
  await updateTakeInPlace("u_profile_a", target.id, {
    observations: {
      rate: { status: "valid", spokenSyllables: 11, syllablesPerSec: 4 },
      fluency: { status: "valid", pauseCount: 0, pauseRatio: 0 },
    },
  });
  const after = await listHistory("u_profile_a");
  const again = await listHistory("u_profile_a");
  assert.equal(after.takes.length, before.takes.length);
  assert.deepEqual(after.speakingProfile.selectedTakeIds, before.speakingProfile.selectedTakeIds);
  assert.deepEqual(again.speakingProfile.selectedTakeIds, after.speakingProfile.selectedTakeIds);
  assert.equal(again.speakingProfile.recordingCount, after.speakingProfile.recordingCount);
  assert.equal(after.speakingProfile.scopeNote.includes("세션"), true);

  const explained = await explainSpeakingProfile(after.speakingProfile);
  assert.equal(explained.observation, after.speakingProfile.observation);
  assert.equal(explained.nextAction, after.speakingProfile.nextAction);
});

await check("HTTP history profile stays on the session and matches after reload", async () => {
  const http = await import("node:http");
  const mod = await import("../server.js");
  if (typeof mod._resetApiRateLimitsForTests === "function") mod._resetApiRateLimitsForTests();
  const server = http.createServer(mod.app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const request = (method, urlPath, { headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: "127.0.0.1", port, path: urlPath, method, headers },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8"),
            })
          );
        }
      );
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    });
  try {
    const startA = await request("POST", "/api/session/start", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ age: "24", job: "기획", situation: "면접", practiceMode: "read" }),
    });
    assert.equal(startA.status, 200);
    const cookieA = String(startA.headers["set-cookie"]).split(";")[0];
    const userA = JSON.parse(startA.body).userId;
    for (let i = 0; i < 6; i++) {
      await appendTake(userA, baseTake(`http-a-${i}`, { contentHash: `http-a-${i}` }));
    }

    const startB = await request("POST", "/api/session/start", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ age: "25", job: "운영", situation: "면접", practiceMode: "free" }),
    });
    assert.equal(startB.status, 200);
    const cookieB = String(startB.headers["set-cookie"]).split(";")[0];
    const userB = JSON.parse(startB.body).userId;
    await appendTake(userB, baseTake("http-b-0", { contentHash: "http-b-0", practiceMode: "free" }));

    const histA1 = JSON.parse(
      (await request("GET", `/api/history/${userA}`, { headers: { Cookie: cookieA } })).body
    );
    const histA2 = JSON.parse(
      (await request("GET", `/api/history/${userA}`, { headers: { Cookie: cookieA } })).body
    );
    const histB = JSON.parse(
      (await request("GET", `/api/history/${userB}`, { headers: { Cookie: cookieB } })).body
    );
    const cross = await request("GET", `/api/history/${userA}`, { headers: { Cookie: cookieB } });
    assert.equal(cross.status, 403);
    assert.equal(histA1.speakingProfile.recordingCount, 6);
    assert.deepEqual(histA1.speakingProfile.selectedTakeIds, histA2.speakingProfile.selectedTakeIds);
    assert.equal(histA1.speakingProfile.recordingCount, histA2.speakingProfile.recordingCount);
    assert.equal(histB.speakingProfile.recordingCount, 1);
    assert.equal(histB.speakingProfile.selectedTakeIds.includes("http-a-0"), false);
    assert.equal(histA1.takes.length > 5, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

try {
  fs.rmSync(profileDir, { recursive: true, force: true });
} catch {
  /* temp dir cleanup is best-effort */
}

console.log(`\n${passed} feedback checks finished`);
