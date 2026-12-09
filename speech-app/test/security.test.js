/**
 * Security MVP checks: SESSION_SECRET, static data block, session ownership,
 * media IDOR, rate limits, expressAdapter client IP.
 * Run via: npm test
 */

process.env.SESSION_SECRET =
  process.env.SESSION_SECRET ||
  "test-session-secret-32chars-minimum!!";

import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseCookies,
  createSession,
  ensureSession,
  requireSession,
  getSessionUserId,
  getSessionSecret,
  MIN_SESSION_SECRET_LEN,
  ownedMediaFilename,
  isOwnedMediaFilename,
  SESSION_COOKIE,
  _resetSessionsForTests,
} from "../lib/session.js";
import { rateLimit } from "../lib/rateLimit.js";
import { resolveClientIp } from "../lib/expressAdapter.js";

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

check("SESSION_SECRET is required and strong (env only)", () => {
  const secret = getSessionSecret();
  assert.ok(secret.length >= MIN_SESSION_SECRET_LEN);
  assert.equal(secret, process.env.SESSION_SECRET);
});

check("parseCookies decodes values", () => {
  const c = parseCookies("a=1; speech_sid=abc%2Fdef; x=y");
  assert.equal(c.a, "1");
  assert.equal(c[SESSION_COOKIE], "abc/def");
  assert.equal(c.x, "y");
});

check("ensureSession ignores client-claimed userId", () => {
  _resetSessionsForTests();
  const headers = {};
  const req = { headers: {} };
  const res = {
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
  };
  const userId = ensureSession(req, res);
  assert.ok(userId.startsWith("u_"));
  assert.ok(String(headers["set-cookie"] || "").includes(SESSION_COOKIE));

  const sid = String(headers["set-cookie"]).split("=")[1].split(";")[0];
  const req2 = { headers: { cookie: `${SESSION_COOKIE}=${sid}` } };
  const res2 = { setHeader() {} };
  const again = ensureSession(req2, res2);
  assert.equal(again, userId);
});

check("requireSession forbids mismatched userId", async () => {
  _resetSessionsForTests();
  const sid = createSession("u_owner");
  const mw = requireSession({ matchParam: "userId" });

  await new Promise((resolve, reject) => {
    const req = {
      headers: { cookie: `${SESSION_COOKIE}=${sid}` },
      params: { userId: "u_other" },
      body: {},
      query: {},
    };
    const res = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        try {
          assert.equal(this.statusCode, 403);
          assert.equal(body.error, "forbidden");
          resolve();
        } catch (err) {
          reject(err);
        }
      },
    };
    mw(req, res, () => reject(new Error("should not next")));
  });
});

check("requireSession allows matching owner", async () => {
  _resetSessionsForTests();
  const sid = createSession("u_owner");
  const mw = requireSession({ matchParam: "userId" });
  await new Promise((resolve, reject) => {
    const req = {
      headers: { cookie: `${SESSION_COOKIE}=${sid}` },
      params: { userId: "u_owner" },
      body: { userId: "u_owner" },
      query: {},
    };
    const res = {
      status() {
        return this;
      },
      json() {
        reject(new Error("should not respond"));
      },
    };
    mw(req, res, () => {
      try {
        assert.equal(req.sessionUserId, "u_owner");
        assert.equal(getSessionUserId(req), "u_owner");
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });
});

check("owned media filename encodes userId; foreign user rejected", () => {
  const name = ownedMediaFilename("ref", "u_alice", "abc123", "mp3");
  assert.equal(name, "ref_u_alice_abc123.mp3");
  assert.equal(isOwnedMediaFilename(name, "ref", "u_alice", "mp3"), true);
  assert.equal(isOwnedMediaFilename(name, "ref", "u_bob", "mp3"), false);
  assert.equal(
    isOwnedMediaFilename("ref_abc123.mp3", "ref", "u_alice", "mp3"),
    false
  );
});

check("resolveClientIp prefers x-forwarded-for (not 127.0.0.1)", () => {
  assert.equal(
    resolveClientIp({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }),
    "203.0.113.9"
  );
  assert.equal(resolveClientIp({ "x-real-ip": "198.51.100.2" }), "198.51.100.2");
  assert.equal(resolveClientIp({}), "0.0.0.0");
});

check("rateLimit returns 429 after max", async () => {
  const mw = rateLimit({ windowMs: 60_000, max: 2, keyFn: () => "k" });
  const hit = () =>
    new Promise((resolve) => {
      const req = {};
      const res = {
        statusCode: 200,
        setHeader() {},
        status(code) {
          this.statusCode = code;
          return this;
        },
        json() {
          resolve(this.statusCode);
        },
      };
      mw(req, res, () => resolve(200));
    });
  assert.equal(await hit(), 200);
  assert.equal(await hit(), 200);
  assert.equal(await hit(), 429);
});

async function withServer(fn) {
  const mod = await import("../server.js");
  if (typeof mod._resetApiRateLimitsForTests === "function") {
    mod._resetApiRateLimitsForTests();
  }
  const server = http.createServer(mod.app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function request(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

// Deferred factories — must not start until awaited (shared IP rate limiters).
const httpChecks = [
  [
    "HTTP: /data and store.json are not statically served",
    async () => {
      const dataFile = path.join(ROOT, "data", "store.json");
      await fs.mkdir(path.dirname(dataFile), { recursive: true });
      await fs.writeFile(dataFile, JSON.stringify({ probe: true }), "utf8");
      await withServer(async (port) => {
        const blocked = await request(port, "GET", "/data/store.json");
        assert.equal(blocked.status, 404);
        const libLeak = await request(port, "GET", "/lib/store.js");
        assert.equal(libLeak.status, 404);
        const serverLeak = await request(port, "GET", "/server.js");
        assert.equal(serverLeak.status, 404);
        const ui = await request(port, "GET", "/");
        assert.equal(ui.status, 200);
        assert.ok(ui.body.toString("utf8").includes("html"));
      });
    },
  ],
  [
    "HTTP: history/takes require session ownership",
    async () => {
      _resetSessionsForTests();
      await withServer(async (port) => {
        const noAuth = await request(port, "GET", "/api/history/u_victim");
        assert.equal(noAuth.status, 401);

        const start = await request(port, "POST", "/api/session/start", {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ age: "20", job: "학생", situation: "면접" }),
        });
        assert.equal(start.status, 200);
        const setCookie = start.headers["set-cookie"];
        assert.ok(setCookie);
        const cookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
        const sidPair = cookie.split(";")[0];
        const me = JSON.parse(start.body.toString("utf8"));

        const own = await request(port, "GET", `/api/history/${me.userId}`, {
          headers: { Cookie: sidPair },
        });
        assert.equal(own.status, 200);

        const other = await request(port, "GET", "/api/history/u_victim", {
          headers: { Cookie: sidPair },
        });
        assert.equal(other.status, 403);
      });
    },
  ],
  [
    "HTTP: TTS GET refuses foreign owner filename (IDOR)",
    async () => {
      _resetSessionsForTests();
      await withServer(async (port) => {
        const start = await request(port, "POST", "/api/session/start", {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ age: "20", job: "학생", situation: "면접" }),
        });
        assert.equal(start.status, 200);
        const cookie = (Array.isArray(start.headers["set-cookie"])
          ? start.headers["set-cookie"][0]
          : start.headers["set-cookie"]
        ).split(";")[0];

        const foreign = await request(
          port,
          "GET",
          "/api/tts/ref_u_other_deadbeef.mp3",
          { headers: { Cookie: cookie } }
        );
        assert.equal(foreign.status, 403);

        const clipForeign = await request(
          port,
          "GET",
          "/api/clips/clip_u_other_deadbeef.mp3",
          { headers: { Cookie: cookie } }
        );
        assert.equal(clipForeign.status, 403);
      });
    },
  ],
  [
    "HTTP: /api/session/start is rate-limited",
    async () => {
      _resetSessionsForTests();
      const prev = process.env.RATE_LIMIT_SESSION_START_MAX;
      process.env.RATE_LIMIT_SESSION_START_MAX = "2";
      try {
        await withServer(async (port) => {
          const statuses = [];
          for (let i = 0; i < 3; i++) {
            const res = await request(port, "POST", "/api/session/start", {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ age: "20", job: "학생", situation: "면접" }),
            });
            statuses.push(res.status);
          }
          assert.deepEqual(statuses, [200, 200, 429]);
        });
      } finally {
        if (prev == null) delete process.env.RATE_LIMIT_SESSION_START_MAX;
        else process.env.RATE_LIMIT_SESSION_START_MAX = prev;
      }
    },
  ],
  [
    "HTTP: /api/tts requires session (401 before abuse)",
    async () => {
      await withServer(async (port) => {
        const res = await request(port, "POST", "/api/tts", {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "안녕하세요" }),
        });
        assert.equal(res.status, 401);
      });
    },
  ],
];

for (const [name, fn] of httpChecks) {
  await check(name, fn);
}
console.log(`\nsecurity tests done (${passed} assertions logged)`);
