/**
 * Recording replay: streamed take audio, listen windows, and take isolation.
 */

process.env.SESSION_SECRET =
  process.env.SESSION_SECRET || "test-session-secret-32chars-minimum!!";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildTakeFeedback,
  finiteSpan,
  pairListenLabel,
} from "../lib/takeFeedback.js";
import { dispatchToExpress } from "../lib/expressAdapter.js";
import { createSession, SESSION_COOKIE } from "../lib/session.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

function pcmWav(samples = 1600) {
  const dataSize = samples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
  }
  return buf;
}

check("pair listen label uses one button with both words", () => {
  assert.equal(pairListenLabel("팀워크는", "고객에게"), "‘팀워크는’과 ‘고객에게’ 이어 듣기");
  assert.equal(pairListenLabel("문의", "고객"), "‘문의’와 ‘고객’ 이어 듣기");
  assert.equal(finiteSpan(1.2, 1.2), false);
  assert.equal(finiteSpan(-0.1, 0.4), false);
  assert.equal(finiteSpan(0.2, 0.8), true);
});

check("pause listen includes nearby speech and stays inside the recording", () => {
  const fb = buildTakeFeedback({
    status: "complete",
    practiceMode: "read",
    durationSec: 3,
    sttProvider: "elevenlabs",
    sttMode: "live",
    words: [
      { word: "팀워크는", start: 0.4, end: 1.0 },
      { word: "고객에게", start: 1.6, end: 2.2 },
    ],
    observations: {
      fluency: {
        status: "valid",
        internalPauses: [{ start: 1.05, end: 1.5, duration: 0.45 }],
      },
      strength: {
        status: "valid",
        words: [
          { surface: "팀워크는", status: "valid", relativeDb: -1, start: 0.4, end: 1.0 },
          { surface: "고객에게", status: "valid", relativeDb: 4, start: 1.6, end: 2.2 },
        ],
      },
    },
  });
  const pause = fb.listens.find((item) => item.kind === "pause");
  assert.ok(pause);
  assert.ok(pause.start <= 0.4);
  assert.ok(pause.end >= 2.2);
  assert.ok(pause.start >= 0);
  assert.ok(pause.end <= 3);
  const pair = fb.listens.find((item) => item.kind === "words");
  assert.equal(pair.label, "‘팀워크는’과 ‘고객에게’ 이어 듣기");
  assert.deepEqual(
    pair.spans.map((span) => span.surface),
    ["팀워크는", "고객에게"]
  );
});

check("invalid word or pause ranges do not create listen buttons", () => {
  const fb = buildTakeFeedback({
    status: "complete",
    practiceMode: "free",
    sttProvider: "elevenlabs",
    sttMode: "live",
    observations: {
      fluency: {
        status: "valid",
        internalPauses: [{ start: 2, end: 1.5 }],
      },
      strength: {
        status: "valid",
        words: [
          { surface: "문의", status: "valid", relativeDb: 1, start: 0.2, end: 0.2 },
          { surface: "고객", status: "valid", relativeDb: 5, start: 0.8, end: 1.1 },
        ],
      },
    },
  });
  assert.equal(fb.listens.length, 0);
});

check("client keeps one pair button and cancels queued playback", () => {
  const src = requireSource();
  assert.equal(src.includes("두 단어의 소리 비교하기"), false);
  assert.ok(src.includes('data-action="play-pair"'));
  assert.ok(src.includes("playGeneration"));
  assert.ok(src.includes("stopTakePlayback"));
  assert.ok(src.includes("이 구간을 재생하지 못했어요. 전체 녹음으로 들어보세요."));
  assert.ok(src.includes("전체 녹음 듣기"));
  assert.ok(src.includes("canPlayFull ? fb.listens"));
});

function requireSource() {
  return readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
}

const checks = [];

checks.push(
  check("adapter returns the full take WAV instead of an empty audio body", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "speech-replay-"));
    process.env.SPEECH_DATA_DIR = dir;
    const wav = pcmWav();
    const wavDir = path.join(dir, "wav");
    await fs.mkdir(wavDir, { recursive: true });
    const wavPath = path.join(wavDir, "take_replay_a.wav");
    await fs.writeFile(wavPath, wav);

    const { upsertUser, appendTake } = await import("../lib/store.js");
    const { app } = await import("../server.js");
    const userId = "u_replay_owner";
    await upsertUser(userId, { age: "24", job: "교사", situation: "면접" });
    await appendTake(userId, {
      id: "take_replay_a",
      wavPath,
      status: "complete",
      practiceMode: "read",
      sttProvider: "elevenlabs",
    });

    const sid = createSession(userId);
    const request = new Request(`http://speech.local/api/takes/${userId}/take_replay_a/audio`, {
      headers: { cookie: `${SESSION_COOKIE}=${sid}` },
    });
    const res = await dispatchToExpress(app, request);
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(res.status, 200);
    assert.match(String(res.headers.get("content-type") || ""), /audio\/wav/);
    assert.equal(body.length, wav.length);
    assert.equal(body.subarray(0, 4).toString(), "RIFF");
    assert.equal(body.subarray(8, 12).toString(), "WAVE");

    const foreign = new Request(`http://speech.local/api/takes/${userId}/take_replay_a/audio`, {
      headers: { cookie: `${SESSION_COOKIE}=${createSession("u_other")}` },
    });
    const denied = await dispatchToExpress(app, foreign);
    assert.equal(denied.status, 403);

    const missing = new Request(`http://speech.local/api/takes/${userId}/take_missing/audio`, {
      headers: { cookie: `${SESSION_COOKIE}=${sid}` },
    });
    const gone = await dispatchToExpress(app, missing);
    assert.equal(gone.status, 404);
  })
);

await Promise.all(checks);
console.log(`\nrecording replay tests done (${passed} assertions logged)`);
