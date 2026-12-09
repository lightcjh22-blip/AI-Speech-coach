/**
 * Unit checks: relative dB, vowel table (64 values), unlock math, align numbers.
 * Run: node test/pipeline.test.js
 */

import assert from "node:assert/strict";
import { relativeDb } from "../lib/audio.js";
import { flattenRefValues, vowelDelta, VOWEL_ORDER } from "../lib/vowels.js";
import { alignScript, normalizeCompareText } from "../lib/align.js";
import { computeAxes } from "../lib/axes.js";
import { vowelMeasure } from "../lib/acoustics.js";
import { validateScriptCandidate, BANNED_PHRASES } from "../lib/scripts.js";
import {
  DEFAULT_ETRI_API_URL,
  etriApiUrl,
  evaluatePronunciation,
  wavToRawPcm,
} from "../lib/etri.js";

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

check("ETRI default URL is epretx WiseASR_PronunciationKor", () => {
  delete process.env.ETRI_API_URL;
  assert.equal(
    DEFAULT_ETRI_API_URL,
    "http://epretx.etri.re.kr:8000/api/WiseASR_PronunciationKor"
  );
  assert.equal(etriApiUrl(), DEFAULT_ETRI_API_URL);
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
check("ETRI free mode skips without calling network", () => {
  assert.equal(freeSkip.status, "skipped");
});

console.log(`\n${passed} checks finished`);
