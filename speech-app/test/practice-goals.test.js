/**
 * Practice-goal generation, take binding, observation limits, and replay.
 */

process.env.SESSION_SECRET =
  process.env.SESSION_SECRET || "test-session-secret-32chars-minimum!!";

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  attachPracticeGoal,
  buildPracticeGoal,
  calledParticle,
  displayKeyword,
  findOccurrence,
  questionsLookAlike,
  subjectParticle,
  verifyPracticeGoal,
} from "../lib/practiceGoals.js";
import { generateFeedback } from "../lib/coach.js";
import { objectParticle } from "../lib/takeFeedback.js";
import { generateScripts } from "../lib/scriptGen.js";
import { nextSpoken, peekQueue, _resetQueues } from "../lib/scriptQueue.js";
import { scriptsFor } from "../lib/scripts.js";
import { buildTakeFeedback } from "../lib/takeFeedback.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-goals-"));
process.env.SPEECH_DATA_DIR = dataDir;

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

const teamScript = attachPracticeGoal({
  id: "iv_teamwork",
  situation: "면접",
  mode: "read",
  question: "서비스직에서 팀워크가 중요한 이유는 무엇인가요?",
  answer:
    "팀워크는 고객에게 일관된 서비스를 제공하는 데 도움이 됩니다. 서로 역할을 공유해야 고객이 언제 방문하더라도 같은 수준의 서비스를 받을 수 있기 때문입니다.",
  role: "지원자",
});

check("first reading script gets one keyword goal tied to a real eojeol", () => {
  assert.equal(teamScript.practiceGoal.id, "keyword_emphasis");
  assert.equal(teamScript.practiceGoal.targets.filter((t) => t.role === "primary").length, 1);
  const primary = teamScript.practiceGoal.targets.find((t) => t.role === "primary");
  assert.equal(primary.surfaceText, "팀워크는");
  assert.equal(primary.displayText, "팀워크");
  assert.ok(teamScript.answer.includes(primary.surfaceText));
  assert.equal(teamScript.answer.includes("/"), false);
  assert.equal(verifyPracticeGoal(teamScript, teamScript.practiceGoal).ok, true);
});

check("particle display stays natural and repeated eojeol keeps occurrence", () => {
  assert.equal(displayKeyword("팀워크는"), "팀워크");
  const repeated = attachPracticeGoal(
    {
      id: "repeat",
      situation: "면접",
      mode: "read",
      question: "반복",
      answer: "고객은 먼저 확인하고, 고객은 나중에 안내합니다. 직원은 순서를 지킵니다.",
      role: "지원자",
    },
    { preferId: "reading_completeness" }
  );
  const customers = repeated.practiceGoal.targets.filter((t) => t.surfaceText === "고객은");
  assert.ok(customers.length >= 2);
  assert.notEqual(customers[0].occurrence, customers[1].occurrence);
  const found = findOccurrence(repeated.answer, "고객은", 2);
  assert.ok(found);
  assert.equal(customers[1].occurrence, 2);
});

check("goal does not pick a word missing from the script", () => {
  const fake = {
    ...teamScript.practiceGoal,
    targets: [{ displayText: "없는말", surfaceText: "없는말", occurrence: 1, role: "primary" }],
  };
  assert.equal(verifyPracticeGoal(teamScript, fake).ok, false);
});

check("practice mode and goal stay compatible", () => {
  const free = attachPracticeGoal({
    id: "free1",
    situation: "면접",
    mode: "free",
    question: "서비스직에서 가장 중요하다고 생각하는 역량은 무엇인가요?",
    answer: "",
    role: "지원자",
  });
  assert.equal(free.practiceGoal.id, "answer_first");
  const field = attachPracticeGoal({
    id: "field1",
    situation: "현장",
    mode: "field",
    question: "주문한 게 아직 안 왔는데요",
    answer: "기다리셨죠. 주문 번호 알려 주시면 어디까지 왔는지 확인해 드릴게요.",
    role: "직원",
  });
  assert.equal(field.practiceGoal.id, "meaningful_pause");
  assert.ok(field.practiceGoal.phraseBoundary);
  assert.equal(field.answer.includes("/"), false);
});

check("later scripts avoid repeating the same goal when another goal fits", () => {
  const next = attachPracticeGoal(teamScript, { lastGoalId: "keyword_emphasis" });
  assert.notEqual(next.practiceGoal.id, "keyword_emphasis");
});

check("fallback and generated scripts all carry a goal", async () => {
  delete process.env.OPENAI_API_KEY;
  const generated = await generateScripts({
    situation: "면접",
    mode: "read",
    jobTitle: "바리스타",
    jobId: "custom",
    jobSource: "custom",
  });
  assert.ok(generated.length >= 1);
  assert.ok(generated[0].practiceGoal?.id);
  assert.equal(verifyPracticeGoal(generated[0], generated[0].practiceGoal).ok, true);
  const fallback = attachPracticeGoal(scriptsFor("면접", "read")[0]);
  assert.ok(fallback.practiceGoal?.id);
  _resetQueues();
  const queued = await nextSpoken("u_goal_q", "면접", "read", { jobTitle: "바리스타" });
  const peeked = await peekQueue("u_goal_q", "면접", "read", "바리스타");
  assert.ok(queued.practiceGoal?.id);
  assert.ok(peeked[0]?.practiceGoal?.id);
});

check("near-duplicate questions are treated as the same question", () => {
  assert.equal(
    questionsLookAlike(
      "서비스직에서 고객의 불만을 처리할 때 어떤 방식으로 접근하시겠습니까?",
      "서비스직에서 고객 불만을 처리할 때 어떤 방식으로 접근하나요?"
    ),
    true
  );
});

const primaryTarget = teamScript.practiceGoal.targets.find((t) => t.role === "primary");
const comparisonTarget = teamScript.practiceGoal.targets.find((t) => t.role === "comparison");

function keywordTake(extra = {}) {
  return {
    id: "take_goal_1",
    createdAt: "2026-12-12T05:00:00.000Z",
    status: "complete",
    practiceMode: "read",
    scriptId: teamScript.id,
    scriptText: teamScript.answer,
    question: teamScript.question,
    practiceGoal: teamScript.practiceGoal,
    hasAudio: true,
    transcript: teamScript.answer,
    alignment: { mode: "read", matchRate: 0.9, misses: [] },
    observations: {
      strength: {
        status: "valid",
        words: [
          { surface: primaryTarget.surfaceText, status: "valid", relativeDb: 4.2, start: 0.3, end: 0.8 },
          { surface: comparisonTarget.surfaceText, status: "valid", relativeDb: 0.4, start: 1.4, end: 1.9 },
        ],
      },
      fluency: { status: "valid", internalPauses: [] },
      rate: { status: "valid", syllablesPerSec: 4.1, speechStart: 0.2, speechEnd: 6.2 },
    },
    words: [
      { word: primaryTarget.surfaceText, start: 0.3, end: 0.8 },
      { word: comparisonTarget.surfaceText, start: 1.4, end: 1.9 },
    ],
    ...extra,
  };
}

check("keyword observation uses designated words only", () => {
  const fb = buildTakeFeedback(keywordTake(), { hasAudio: true });
  assert.match(fb.title, /중요한 단어 살려 말하기/);
  assert.equal(fb.goalWord, "팀워크");
  assert.ok(fb.observations.some((line) => line.includes("팀워크는")));
  assert.equal(fb.observations.some((line) => line.includes("목표 달성에 성공")), false);
  assert.equal(JSON.stringify(fb).includes("목표에 적혀 있지 않아요"), false);
});

await check("quoted words choose particles from the final syllable", async () => {
  assert.equal(subjectParticle("주문"), "이");
  assert.equal(subjectParticle("사과"), "가");
  assert.equal(calledParticle("주문"), "이라는");
  assert.equal(calledParticle("사과"), "라는");
  assert.equal(objectParticle("주문"), "을");
  assert.equal(objectParticle("사과"), "를");

  const consonantListen = buildTakeFeedback(
    keywordTake({
      practiceGoal: {
        id: "keyword_emphasis",
        title: "중요한 단어 살려 말하기",
        targets: [{ role: "primary", displayText: "주문", surfaceText: "주문" }],
      },
    }),
    { hasAudio: true }
  );
  assert.equal(consonantListen.listenFor, "녹음을 다시 들으며 ‘주문’이라는 말이 귀에 들어오는지 확인해 보세요.");
  assert.equal(consonantListen.listenFor.includes("‘주문’라는"), false);

  const vowelListen = buildTakeFeedback(
    keywordTake({
      practiceGoal: {
        id: "keyword_emphasis",
        title: "중요한 단어 살려 말하기",
        targets: [{ role: "primary", displayText: "사과", surfaceText: "사과" }],
      },
    }),
    { hasAudio: true }
  );
  assert.equal(vowelListen.listenFor, "녹음을 다시 들으며 ‘사과’라는 말이 귀에 들어오는지 확인해 보세요.");
  assert.equal(vowelListen.listenFor.includes("‘사과’이라는"), false);

  const consonantMiss = buildTakeFeedback({
    practiceMode: "read",
    scriptText: "먼저 주문 내역을 확인하겠습니다.",
    transcript: "먼저 내역을 확인했습니다.",
    hasAudio: true,
    alignment: { mode: "read", matchRate: 0.8, misses: [{ surface: "주문" }] },
  });
  assert.ok(consonantMiss.observations.some((line) => line === "대본의 ‘주문’이 들리지 않았어요."));

  const vowelMiss = buildTakeFeedback({
    practiceMode: "read",
    scriptText: "먼저 사과하겠습니다.",
    transcript: "먼저 확인하겠습니다.",
    hasAudio: true,
    alignment: { mode: "read", matchRate: 0.8, misses: [{ surface: "사과" }] },
  });
  assert.ok(vowelMiss.observations.some((line) => line === "대본의 ‘사과’가 들리지 않았어요."));

  const consonantComplete = buildTakeFeedback({
    practiceMode: "read",
    scriptText: "먼저 주문 내역을 확인하겠습니다.",
    transcript: "먼저 내역을 확인했습니다.",
    hasAudio: true,
    alignment: { mode: "read", matchRate: 0.8, misses: [{ surface: "주문" }] },
    practiceGoal: {
      id: "reading_completeness",
      title: "중요한 단어 끝까지 읽기",
      targets: [{ role: "primary", displayText: "주문", surfaceText: "주문" }],
    },
  });
  assert.ok(
    consonantComplete.observations.some((line) =>
      line.includes("굵게 표시된 ‘주문’이 이번 전사에서 바로 확인되지 않았어요.")
    )
  );

  const vowelComplete = buildTakeFeedback({
    practiceMode: "read",
    scriptText: "먼저 사과하겠습니다.",
    transcript: "먼저 확인하겠습니다.",
    hasAudio: true,
    alignment: { mode: "read", matchRate: 0.8, misses: [{ surface: "사과" }] },
    practiceGoal: {
      id: "reading_completeness",
      title: "중요한 단어 끝까지 읽기",
      targets: [{ role: "primary", displayText: "사과", surfaceText: "사과" }],
    },
  });
  assert.ok(
    vowelComplete.observations.some((line) =>
      line.includes("굵게 표시된 ‘사과’가 이번 전사에서 바로 확인되지 않았어요.")
    )
  );

  await assert.rejects(generateFeedback({practiceMode: 'read', transcript:'먼저 확인하겠습니다.'}), /unavailable/);
});

check("missing target timing does not substitute another word", () => {
  const fb = buildTakeFeedback(
    keywordTake({
      observations: {
        strength: {
          status: "valid",
          words: [
            { surface: "고객에게", status: "valid", relativeDb: 5, start: 0.9, end: 1.3 },
            { surface: "일관된", status: "valid", relativeDb: 0.2, start: 1.4, end: 1.8 },
          ],
        },
      },
      words: [
        { word: "고객에게", start: 0.9, end: 1.3 },
        { word: "일관된", start: 1.4, end: 1.8 },
      ],
    }),
    { hasAudio: true }
  );
  assert.equal(fb.observations.some((line) => line.includes("고객에게")), false);
  assert.match(fb.listenFor, /팀워크/);
});

check("pause goal links a boundary pause and ignores edge silence", () => {
  const field = attachPracticeGoal({
    id: "field_pause",
    situation: "현장",
    mode: "field",
    question: "주문한 게 아직 안 왔는데요",
    answer: "기다리셨죠. 주문 번호 알려 주시면 어디까지 왔는지 확인해 드릴게요.",
    role: "직원",
  });
  const linked = buildTakeFeedback(
    {
      practiceMode: "field",
      scriptText: field.answer,
      practiceGoal: field.practiceGoal,
      hasAudio: true,
      words: [
        { word: "기다리셨죠", start: 0.4, end: 1.0 },
        { word: "주문", start: 1.5, end: 1.9 },
      ],
      observations: {
        rate: { status: "valid", speechStart: 0.3, speechEnd: 4.5, syllablesPerSec: 4 },
        fluency: {
          status: "valid",
          internalPauses: [
            { start: 0.0, end: 0.25, duration: 0.25 },
            { start: 1.05, end: 1.45, duration: 0.4 },
          ],
        },
      },
    },
    { hasAudio: true }
  );
  assert.ok(linked.listens.some((item) => item.kind === "pause"));
  const unclear = buildTakeFeedback(
    {
      practiceMode: "field",
      scriptText: field.answer,
      practiceGoal: field.practiceGoal,
      hasAudio: true,
      words: [],
      observations: {
        rate: { status: "valid", speechStart: 0.3, speechEnd: 4.5 },
        fluency: { status: "valid", internalPauses: [{ start: 2.0, end: 2.3, duration: 0.3 }] },
      },
    },
    { hasAudio: true }
  );
  assert.equal(unclear.listens.some((item) => item.kind === "pause"), false);
  assert.match(unclear.listenFor, /잠깐 쉬었는지/);
});

check("pace comparison appears only for the same script", () => {
  const paceGoal = buildPracticeGoal(teamScript, { preferId: "speaking_pace" });
  const current = keywordTake({
    practiceGoal: paceGoal,
    observations: { rate: { status: "valid", syllablesPerSec: 3.4, speechStart: 0.2, speechEnd: 6 } },
  });
  const none = buildTakeFeedback(current, { previousTakes: [], hasAudio: true });
  assert.equal(none.observations.some((line) => line.includes("이전 같은 문장")), false);
  const compared = buildTakeFeedback(current, {
    hasAudio: true,
    previousTakes: [
      {
        id: "take_prev",
        createdAt: "2026-12-12T04:00:00.000Z",
        question: teamScript.question,
        practiceMode: "read",
        scriptId: teamScript.id,
        scriptText: teamScript.answer,
        observations: { rate: { status: "valid", syllablesPerSec: 4.4 } },
      },
    ],
  });
  assert.ok(compared.observations.some((line) => line.includes("이전 같은 문장")));
  assert.equal(compared.observations.join(" ").includes("음절"), false);
});

check("reading completeness does not apply to free answers or mock transcripts", () => {
  const goal = buildPracticeGoal(teamScript, { preferId: "reading_completeness" });
  const free = buildTakeFeedback({
    practiceMode: "free",
    practiceGoal: { ...goal, id: "answer_first", title: "결론부터 말하기" },
    transcript: "저는 경청이 가장 중요하다고 생각합니다.",
    hasAudio: true,
    alignment: { mode: "free", misses: [{ surface: "팀워크는" }] },
  });
  assert.equal(free.observations.some((line) => line.includes("빠뜨")), false);
  const mock = buildTakeFeedback(
    keywordTake({
      practiceGoal: goal,
      transcriptIsMock: true,
      sttProvider: "mock",
      alignment: { mode: "read", matchRate: 0.2, misses: [{ surface: "팀워크는" }] },
    })
  );
  assert.equal(mock.observations.length, 0);
});

check("old takes without a stored goal do not receive a later goal", () => {
  const fb = buildTakeFeedback({
    practiceMode: "read",
    scriptText: teamScript.answer,
    goal: "차분하고 신뢰감 있게",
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
  assert.equal(fb.practiceGoal, null);
  assert.equal(fb.goal, null);
  assert.equal(String(fb.title).includes("중요한 단어"), false);
});

await check("HTTP binds the viewed script goal and keeps it after script change, reload, and reanalyze", async () => {
  const http = await import("node:http");
  const { upsertUser, appendTake, rememberIssuedScript, getTake, listHistory } = await import("../lib/store.js");
  const mod = await import("../server.js");
  if (typeof mod._resetApiRateLimitsForTests === "function") mod._resetApiRateLimitsForTests();
  const server = http.createServer(mod.app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const request = (method, urlPath, { headers = {}, body, cookie } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: urlPath,
          method,
          headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks),
            })
          );
        }
      );
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    });

  try {
    const start = await request("POST", "/api/session/start", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        age: "24",
        job: "서비스",
        situation: "면접",
        practiceMode: "read",
      }),
    });
    assert.equal(start.status, 200);
    const started = JSON.parse(start.body.toString("utf8"));
    const cookie = String(start.headers["set-cookie"]).split(";")[0];
    assert.ok(started.script?.practiceGoal?.id);
    const scriptA = started.script;

    const next = await request("POST", "/api/scripts/next", {
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        situation: "면접",
        practiceMode: "read",
        job: "서비스",
        jobTitle: "서비스",
      }),
    });
    assert.equal(next.status, 200);
    const scriptB = JSON.parse(next.body.toString("utf8")).script;
    assert.ok(scriptB?.practiceGoal?.id);

    const wav = path.join(dataDir, "goal.wav");
    const { execFileSync } = await import("node:child_process");
    execFileSync("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1.2",
      "-ac",
      "1",
      "-ar",
      "16000",
      wav,
    ]);
    const audio = fs.readFileSync(wav);

    const boundary = "----goalboundary";
    const parts = [];
    const field = (name, value) => {
      parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
    };
    field("scriptId", scriptA.id);
    field("script", scriptA.answer);
    field("scriptText", scriptA.answer);
    field("question", scriptA.question);
    field("practiceMode", "read");
    field("situation", "면접");
    field("practiceGoal", JSON.stringify(scriptA.practiceGoal));
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="take.wav"\r\nContent-Type: audio/wav\r\n\r\n`
    );
    const body = Buffer.concat([
      Buffer.from(parts.join("")),
      audio,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    let etriCalls = 0;
    process.env.ETRI_ENABLED = 'false';
    const originalFetch = globalThis.fetch;
    process.env.OPENAI_API_KEY = 'isolated-vendor-fixture';
    process.env.ETRI_ACCESS_KEY = 'isolated-vendor-fixture';
    process.env.ELEVENLABS_API_KEY = '';
    globalThis.fetch = async (url, options) => {
      if (String(url).includes('/audio/transcriptions')) return {ok:true,json:async()=>({text:scriptA.answer,words:scriptA.answer.split(/\s+/).map((word,i)=>({word,start:i*.04,end:(i+1)*.04}))})};
      if (String(url).includes('WiseASR_PronunciationKor')) { etriCalls++; throw new Error('Unexpected ETRI request'); }
      if (String(url).includes('/chat/completions')) return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({feedbackText:'실제 전사에서 확인한 행동을 한 문장으로 정리해 보세요.',clips:[]})}}]})};
      throw new Error('Unexpected network request in isolated test');
    };
    const analyzed = await request("POST", "/api/analyze", {
      cookie,
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body,
    });
    globalThis.fetch = originalFetch;
    process.env.OPENAI_API_KEY = '';
    process.env.ETRI_ACCESS_KEY = '';
    assert.equal(analyzed.status, 200, analyzed.body.toString("utf8").slice(0, 300));
    const result = JSON.parse(analyzed.body.toString("utf8"));
    assert.equal(result.practiceGoal.id, scriptA.practiceGoal.id);
    assert.equal(result.nextScript, null);
    const saved = await getTake(started.userId, result.takeId);
    assert.equal(saved.practiceGoal.id, scriptA.practiceGoal.id);
    assert.equal(saved.scriptId, scriptA.id);
    assert.equal(etriCalls, 0);
    assert.equal(saved.etri.reasonCode, 'disabled_by_configuration');
    assert.equal(result.axes.unlockedCount, 5);
    assert.equal(saved.coachMode, 'live');

    if (typeof mod._resetApiRateLimitsForTests === "function") mod._resetApiRateLimitsForTests();
    const reanalyzed = await request(
      "POST",
      `/api/takes/${started.userId}/${result.takeId}/reanalyze`,
      { cookie, headers: { "Content-Type": "application/json" }, body: "{}" }
    );
    assert.equal(reanalyzed.status, 200, reanalyzed.body.toString("utf8").slice(0, 300));
    const again = JSON.parse(reanalyzed.body.toString("utf8"));
    assert.equal(again.practiceGoal.id, scriptA.practiceGoal.id);
    assert.equal((await getTake(started.userId, result.takeId)).practiceGoal.id, scriptA.practiceGoal.id);

    if (typeof mod._resetApiRateLimitsForTests === "function") mod._resetApiRateLimitsForTests();
    const mismatch = await request("POST", "/api/analyze", {
      cookie,
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body: (() => {
        const bad = [];
        const add = (name, value) => {
          bad.push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
        };
        add("scriptId", scriptA.id);
        add("script", scriptA.answer);
        add("question", scriptA.question);
        add("practiceMode", "read");
        add(
          "practiceGoal",
          JSON.stringify({
            ...scriptA.practiceGoal,
            id: "speaking_pace",
            targets: [{ displayText: "없는말", surfaceText: "없는말", occurrence: 1, role: "primary" }],
          })
        );
        bad.push(
          `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="take.wav"\r\nContent-Type: audio/wav\r\n\r\n`
        );
        return Buffer.concat([Buffer.from(bad.join("")), audio, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      })(),
    });
    assert.equal(mismatch.status, 409);

    const hist = JSON.parse(
      (await request("GET", `/api/history/${started.userId}`, { cookie })).body.toString("utf8")
    );
    const restored = hist.takes.find((take) => take.id === result.takeId);
    assert.equal(restored.practiceGoal.id, scriptA.practiceGoal.id);
    assert.match(restored.feedback.title, new RegExp(scriptA.practiceGoal.title));

    const replay = await request("POST", "/api/scripts/replay", {
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ takeId: result.takeId }),
    });
    assert.equal(replay.status, 200);
    const replayed = JSON.parse(replay.body.toString("utf8"));
    assert.equal(replayed.script.question, scriptA.question);
    assert.equal(replayed.script.answer, scriptA.answer);
    assert.equal(replayed.script.practiceGoal.id, scriptA.practiceGoal.id);
    assert.equal(replayed.replayOfTakeId, result.takeId);

    const other = await request("POST", "/api/session/start", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        age: "25",
        job: "운영",
        situation: "면접",
        practiceMode: "free",
      }),
    });
    const otherCookie = String(other.headers["set-cookie"]).split(";")[0];
    const stolen = await request("POST", "/api/scripts/replay", {
      cookie: otherCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ takeId: result.takeId }),
    });
    assert.equal(stolen.status, 404);

    await upsertUser("u_old_goal", { age: "24", job: "기획", situation: "면접", practiceMode: "read" });
    await appendTake("u_old_goal", {
      id: "take_old_nogoal",
      practiceMode: "read",
      scriptText: "예약을 변경해 주세요.",
      question: "예약",
      goal: "차분하고 신뢰감 있게",
    });
    const oldHist = await listHistory("u_old_goal");
    assert.equal(oldHist.takes[0].practiceGoal, null);
    assert.equal(oldHist.takes[0].feedback.practiceGoal, null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

try {
  fs.rmSync(dataDir, { recursive: true, force: true });
} catch {
  /* best effort */
}

console.log(`\n${passed} practice-goal checks finished`);
