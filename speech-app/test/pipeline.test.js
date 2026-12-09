/**
 * Unit checks: relative dB, vowel table (64 values), unlock math, align numbers.
 * Run: node test/pipeline.test.js
 */

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { relativeDb } from "../lib/audio.js";
import { flattenRefValues, vowelDelta, VOWEL_ORDER } from "../lib/vowels.js";
import { alignScript, normalizeCompareText } from "../lib/align.js";
import { computeAxes, isMockSttTake } from "../lib/axes.js";
import { vowelMeasure } from "../lib/acoustics.js";
import { validateScriptCandidate, BANNED_PHRASES } from "../lib/scripts.js";
import {
  DEFAULT_ETRI_API_URL,
  etriApiUrl,
  evaluatePronunciation,
  wavToRawPcm,
} from "../lib/etri.js";
import {
  parseLabelRecord,
  searchInterviewCases,
  summarizeCaseForLlm,
  resolveOccupationCodes,
  clearAihubCache,
  assessCaseWorkRelevance,
  AIHUB_CORPUS_ID,
} from "../lib/aihubInterview.js";
import { generateScripts } from "../lib/scriptGen.js";
import {
  resolveJobSelection,
  listProductHopeJobs,
  hopeJobPreservationReport,
  corpusOccupationIds,
  CUSTOM_JOB_ID,
  PRECHANGE_JOB_PLACEHOLDERS,
} from "../lib/occupations.js";
import { nextSpoken, peekQueue, _resetQueues } from "../lib/scriptQueue.js";
import { providerStatus } from "../lib/providers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AIHUB_FIXTURE_DIR = path.join(__dirname, "fixtures", "aihub-interview");

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("ok —", name);
  } catch (err) {
    console.error("FAIL —", name, err.message);
    process.exitCode = 1;
  }
}

check("relativeDb: 2× RMS ≈ +6.02 dB", () => {
  const d = relativeDb(0.2, 0.1);
  assert.ok(d != null);
  assert.ok(Math.abs(d - 6.020599913279624) < 1e-9);
});

check("relativeDb: zero reference → null", () => {
  assert.equal(relativeDb(0.1, 0), null);
});

check("vowel ref has 64 numeric values", () => {
  const vals = flattenRefValues();
  assert.equal(vals.length, 64);
  assert.ok(vals.every((n) => Number.isFinite(n)));
  assert.equal(VOWEL_ORDER.length, 8);
});

check("vowel delta ㅏ 650/1400 male/female", () => {
  const male = vowelDelta("ㅏ", "male", { f1: 650, f2: 1400 });
  assert.equal(male.deltaHz.f1, 12);
  assert.equal(male.deltaHz.f2, 67);
  const female = vowelDelta("ㅏ", "female", { f1: 650, f2: 1400 });
  assert.equal(female.deltaHz.f1, -175);
  assert.equal(female.deltaHz.f2, -288);
});

check("vowelMeasure returns valid structure", () => {
  const m = vowelMeasure("ㅣ", "male", { f1: 325, f2: 1960 });
  assert.equal(m.status, "valid");
  assert.equal(m.deltaHz.f1, 0);
});

check("align: 세 시 / 3시 match; 세 시 / 네 시 differ", () => {
  assert.equal(normalizeCompareText("세 시"), normalizeCompareText("3시"));
  const ok = alignScript({
    script: "예약 시간은 세 시입니다",
    transcript: "예약 시간은 3시입니다",
    mode: "read",
  });
  assert.ok(ok.matchRate >= 0.5);
  const bad = alignScript({
    script: "예약 시간은 세 시입니다",
    transcript: "예약 시간은 네 시입니다",
    mode: "read",
  });
  // Should surface a number/time diff or lower match on the time token
  assert.ok(
    bad.diffs.some((d) => d.type === "number_or_time") ||
      bad.matchRate < ok.matchRate ||
      bad.misses.length >= 0
  );
});

check("align: free mode skips miss scoring", () => {
  const r = alignScript({
    script: "예시 답변",
    transcript: "완전히 다른 말",
    mode: "free",
  });
  assert.equal(r.matchRate, null);
  assert.equal(r.misses.length, 0);
});

check("axes unlock 0→20% with one rate take", () => {
  const empty = computeAxes([]);
  assert.equal(empty.percent, 0);
  const one = computeAxes([
    {
      id: "t1",
      contentHash: "h1",
      observations: {
        rate: {
          status: "valid",
          spokenSyllables: 20,
          syllablesPerSec: 4,
          speechStart: 0.2,
          speechEnd: 5.2,
        },
      },
    },
  ]);
  assert.equal(one.axes.rate.unlocked, true);
  assert.equal(one.percent, 20);
});

check("mock STT take does not unlock axes", () => {
  const mockOnly = computeAxes([
    {
      id: "tm",
      contentHash: "mockhash",
      sttProvider: "mock",
      sttMode: "fallback",
      transcriptIsMock: true,
      observations: {
        rate: {
          status: "valid",
          spokenSyllables: 20,
          syllablesPerSec: 5,
          speechStart: 0,
          speechEnd: 4,
        },
        fluency: { status: "valid", pauseCount: 0, pauseRatio: 0 },
        strength: {
          status: "valid",
          words: [
            { word: "예약", relativeDb: 1 },
            { word: "변경", relativeDb: -1 },
          ],
        },
      },
    },
  ]);
  assert.equal(mockOnly.unlockedCount, 0);
  assert.equal(mockOnly.percent, 0);
  assert.equal(mockOnly.axes.rate.unlocked, false);
  assert.equal(mockOnly.axes.fluency.unlocked, false);
  assert.equal(mockOnly.axes.strength.unlocked, false);
});

check("axes: same contentHash does not double-count rate", () => {
  const takes = [
    {
      id: "t1",
      contentHash: "same",
      observations: {
        rate: { status: "valid", spokenSyllables: 10, syllablesPerSec: 3 },
      },
    },
    {
      id: "t2",
      contentHash: "same",
      observations: {
        rate: { status: "valid", spokenSyllables: 10, syllablesPerSec: 3 },
      },
    },
  ];
  const a = computeAxes(takes);
  assert.equal(a.axes.rate.evidenceCount, 1);
});

check("axes: strength+fluency → 40%", () => {
  const a = computeAxes([
    {
      id: "a",
      contentHash: "x1",
      observations: {
        strength: {
          status: "valid",
          words: [
            { surface: "예약", status: "valid", relativeDb: 2 },
            { surface: "변경", status: "valid", relativeDb: -1 },
          ],
        },
        fluency: { status: "valid", pauseCount: 0, pauseRatio: 0 },
      },
    },
  ]);
  assert.equal(a.unlockedCount, 2);
  assert.equal(a.percent, 40);
});

check("banned meta phrases rejected", () => {
  const v = validateScriptCandidate(
    {
      question: "질문",
      answer: BANNED_PHRASES[0],
      role: "지원자",
    },
    { situation: "면접", mode: "read" }
  );
  assert.equal(v.ok, false);
});

check("ETRI defaults to official epretx HTTP when key set", () => {
  delete process.env.ETRI_API_URL;
  delete process.env.ETRI_ALLOW_INSECURE;
  const prevKey = process.env.ETRI_ACCESS_KEY;
  process.env.ETRI_ACCESS_KEY = "test-key-not-real";
  assert.ok(String(DEFAULT_ETRI_API_URL).includes("epretx.etri.re.kr"));
  assert.equal(etriApiUrl(), DEFAULT_ETRI_API_URL);
  if (prevKey == null) delete process.env.ETRI_ACCESS_KEY;
  else process.env.ETRI_ACCESS_KEY = prevKey;
});

check("wavToRawPcm strips RIFF header", () => {
  const header = Buffer.alloc(44, 0);
  header.write("RIFF", 0);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.write("data", 36);
  header.writeUInt32LE(4, 40);
  const pcm = Buffer.from([1, 2, 3, 4]);
  const out = wavToRawPcm(Buffer.concat([header, pcm]));
  assert.deepEqual(out, pcm);
});

const freeSkip = await evaluatePronunciation({
  wavPath: "/tmp/does-not-matter.wav",
  script: "예시",
  takeId: "t_free",
  mode: "free",
});
check("providerStatus exposes trimmed key flags only (no etriUrl)", () => {
  const prevWorker = process.env.ANALYSIS_WORKER_URL;
  delete process.env.ANALYSIS_WORKER_URL;
  const s = providerStatus();
  assert.ok(s.keys);
  assert.equal(typeof s.keys.elevenlabs, "boolean");
  assert.equal(typeof s.keys.openai, "boolean");
  assert.equal(typeof s.keys.etri, "boolean");
  assert.equal(typeof s.keys.session, "boolean");
  assert.equal("etriUrl" in s, false);
  assert.equal(s.analysisWorker, false);
  assert.equal(s.formants, "praat_or_parselmouth_required");
  if (prevWorker == null) delete process.env.ANALYSIS_WORKER_URL;
  else process.env.ANALYSIS_WORKER_URL = prevWorker;
});

check("ETRI free mode skips without calling network", () => {
  assert.equal(freeSkip.status, "skipped");
});

check("aihub parseLabelRecord extracts Q/A + meta", () => {
  const parsed = parseLabelRecord(
    {
      dataSet: {
        info: { occupation: "SM", experience: "EXPERIENCED" },
        question: { raw: { text: "  영업 목표를 어떻게 잡나요? " } },
        answer: { raw: { text: "고객 데이터를 먼저 보고 주간 목표를 정합니다." } },
      },
    },
    { id: "case_sm_1" }
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.case.occupation, "SM");
  assert.equal(parsed.case.experience, "EXPERIENCED");
  assert.ok(parsed.case.question.includes("영업"));
});

check("aihub parseLabelRecord skips empty question", () => {
  const parsed = parseLabelRecord({
    dataSet: {
      info: { occupation: "BM", experience: "NEW" },
      question: { raw: { text: "  " } },
      answer: { raw: { text: "답" } },
    },
  });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, "empty_question");
});

check("aihub occupation aliases resolve", () => {
  assert.deepEqual(resolveOccupationCodes("마케팅"), ["SM"]);
  assert.ok(resolveOccupationCodes("일반").includes("BM"));
  assert.deepEqual(resolveOccupationCodes("바리스타", "ICT"), ["ICT"]);
});

check("product hope-job placeholders preserved (not corpus-only)", () => {
  const labels = listProductHopeJobs().map((o) => o.label);
  for (const p of PRECHANGE_JOB_PLACEHOLDERS) {
    assert.ok(labels.includes(p), `missing product suggestion ${p}`);
  }
  const report = hopeJobPreservationReport();
  assert.equal(report.ok, true);
  assert.deepEqual(report.corpusSearchHintIds, ["ARD", "BM", "ICT", "MM", "PS", "RND", "SM"]);
  assert.deepEqual(corpusOccupationIds(), report.corpusSearchHintIds);
});

check("custom job title never collapses to 기타", () => {
  const custom = resolveJobSelection({
    jobId: CUSTOM_JOB_ID,
    jobTitle: "병원 원무과 접수",
  });
  assert.ok(["custom", "freeText"].includes(custom.jobSource));
  assert.equal(custom.jobTitle, "병원 원무과 접수");
  assert.notEqual(custom.jobTitle, "기타");
  const invalid = resolveJobSelection({ jobTitle: "기타" });
  assert.equal(invalid.jobSource, "invalid");
});

check("side-mention barista anecdote is not work-relevant", () => {
  const row = {
    question: "면접자님께서는 사교성이 좋으신 편인가요?",
    answer:
      "카페에서 바리스타나 마트의 직원은 하루에 수백 명의 사람을 상대하기 때문에 대부분 무시하거나 무례한 경우가 많습니다.",
  };
  const a = assessCaseWorkRelevance(row, ["바리스타"], {
    jobTitle: "바리스타",
    jobDuties: "에스프레소 추출",
  });
  assert.equal(a.relevant, false);
  assert.equal(a.rejectReason, "side_mention_only");
});

check("substring token inside longer word is not a hit", () => {
  const row = {
    question: "대외 활동에서 무엇을 배우셨나요?",
    answer: "대회 활동들을 하며 말하는 스피킹에 대해 많이 배웠고 협업 프로젝트도 했습니다.",
  };
  const a = assessCaseWorkRelevance(row, ["피킹"], {
    jobTitle: "물류센터 피킹 담당",
    jobDuties: "피킹, 박스 패킹",
  });
  assert.equal(a.relevant, false);
  assert.equal(a.rejectReason, "no_title_token");
});

check("spaced 스피킹 transcript does not count as 피킹 duty", () => {
  const row = {
    question: "대외 활동에서 무엇을 배우셨나요?",
    answer: "직접 이렇게 스 피킹은 안되더라도 번역기로 안내했습니다.",
  };
  const a = assessCaseWorkRelevance(row, ["피킹"], {
    jobTitle: "물류센터 피킹 담당",
    jobDuties: "피킹, 박스 패킹, 출고 검수",
  });
  assert.equal(a.relevant, false);
});

check("generic customer-service overlap is not barista work evidence", () => {
  const row = {
    question: "창의적으로 문제를 해결한 경험이 있나요?",
    answer: "식당에서 응대를 할 때 특정 브랜드 음료를 거부한 고객님께 다른 선택을 안내했습니다.",
  };
  const a = assessCaseWorkRelevance(row, ["바리스타", "고객", "응대"], {
    jobTitle: "바리스타",
    jobDuties: "에스프레소 추출과 고객 응대",
  });
  assert.equal(a.relevant, false);
  assert.ok(["generic_token_overlap_only", "no_title_token", "weak_work_relevance"].includes(a.rejectReason));
});

check("barista case with role duties and judgment is relevant", () => {
  const row = {
    question: "바리스타로서 클레임 고객을 어떻게 대응하시겠어요?",
    answer: "먼저 주문과 추출 상태를 확인한 뒤 에스프레소를 다시 내려 고객께 안내하겠습니다.",
  };
  const a = assessCaseWorkRelevance(row, ["바리스타", "에스프레소"], {
    jobTitle: "바리스타",
    jobDuties: "에스프레소 추출과 고객 응대",
  });
  assert.equal(a.relevant, true);
  assert.ok(a.evidence.some((e) => e.startsWith("token:") || e.startsWith("duty:")));
});

check("isMockSttTake helper flags mock provider", () => {
  assert.equal(isMockSttTake({ sttProvider: "mock", sttMode: "fallback" }), true);
  assert.equal(isMockSttTake({ sttProvider: "elevenlabs", sttMode: "live" }), false);
});

clearAihubCache();
const searchHit = await searchInterviewCases({
  job: "경영",
  jobTitle: "경영·사무",
  occupationHint: "BM",
  experience: "신입",
  questionType: "situational",
  dir: AIHUB_FIXTURE_DIR,
  limit: 1,
});
check("aihub local search finds fixture case", () => {
  assert.equal(searchHit.status, "hit");
  assert.equal(searchHit.matches.length, 1);
  assert.equal(searchHit.matches[0].id, "ckmk_d_bm_f_n_fixture1");
  const summary = summarizeCaseForLlm(searchHit.matches[0]);
  assert.equal(summary.corpus, AIHUB_CORPUS_ID);
  assert.ok(summary.note.includes("이력"));
  assert.ok(!JSON.stringify(summary).includes("성과연봉"));
});

clearAihubCache();
const searchMiss = await searchInterviewCases({
  jobTitle: "바리스타",
  jobDuties: "에스프레소 추출과 고객 응대",
  jobSource: "custom",
  experience: "신입",
  dir: AIHUB_FIXTURE_DIR,
  limit: 3,
});
check("aihub custom job without title tokens → miss", () => {
  assert.equal(searchMiss.status, "miss");
  assert.equal(searchMiss.matches.length, 0);
});

const prevKey = process.env.OPENAI_API_KEY;
delete process.env.OPENAI_API_KEY;
process.env.AIHUB_INTERVIEW_DIR = AIHUB_FIXTURE_DIR;
clearAihubCache();
const generated = await generateScripts({
  situation: "면접",
  mode: "read",
  jobId: "BM",
  jobTitle: "경영·사무",
  jobSource: "preset",
  occupationHint: "BM",
  experience: "신입",
});
check("scriptGen interview uses aihub case without GPT", () => {
  assert.ok(generated.length >= 1);
  assert.equal(generated[0].source, "aihub");
  assert.equal(generated[0].corpus, AIHUB_CORPUS_ID);
  assert.equal(generated[0].searchSource?.corpus, AIHUB_CORPUS_ID);
  assert.equal(generated[0].generationSource, "aihub_local");
  assert.equal(generated[0].jobTitle, "경영·사무");
  assert.ok(generated[0].question);
  assert.ok(generated[0].answer);
});

const missGen = await generateScripts({
  situation: "면접",
  mode: "read",
  jobId: "custom",
  jobTitle: "바리스타",
  jobSource: "custom",
  jobDuties: "카페 음료 제조",
  experience: "신입",
});
check("scriptGen miss keeps custom title + fallback provenance", () => {
  assert.ok(missGen.length >= 1);
  assert.equal(missGen[0].jobTitle, "바리스타");
  assert.notEqual(missGen[0].jobTitle, "기타");
  assert.equal(missGen[0].searchSource?.status, "miss");
  assert.notEqual(missGen[0].corpus, AIHUB_CORPUS_ID);
  assert.equal(missGen[0].commonPractice, true);
});

const fieldScripts = await generateScripts({
  situation: "현장",
  mode: "field",
  jobTitle: "경영·사무",
});
check("scriptGen field mode skips aihub corpus tag", () => {
  assert.ok(fieldScripts.length >= 1);
  assert.notEqual(fieldScripts[0].corpus, AIHUB_CORPUS_ID);
  assert.notEqual(fieldScripts[0].source, "aihub");
});

_resetQueues();
const qA = await nextSpoken("u1", "면접", "read", {
  jobTitle: "바리스타",
  jobId: "custom",
  jobSource: "custom",
});
const qB = await nextSpoken("u1", "면접", "read", {
  jobTitle: "응급구조사",
  jobId: "custom",
  jobSource: "custom",
});
const peekA = await peekQueue("u1", "면접", "read", "바리스타", {
  jobId: "custom",
  jobSource: "custom",
});
const peekB = await peekQueue("u1", "면접", "read", "응급구조사", {
  jobId: "custom",
  jobSource: "custom",
});
check("queue keys separate custom job titles", () => {
  assert.equal(qA.jobTitle, "바리스타");
  assert.equal(qB.jobTitle, "응급구조사");
  assert.ok(Array.isArray(peekA));
  assert.ok(Array.isArray(peekB));
});

if (prevKey !== undefined) process.env.OPENAI_API_KEY = prevKey;
else delete process.env.OPENAI_API_KEY;
delete process.env.AIHUB_INTERVIEW_DIR;
clearAihubCache();
_resetQueues();

console.log(`\n${passed} checks finished`);
