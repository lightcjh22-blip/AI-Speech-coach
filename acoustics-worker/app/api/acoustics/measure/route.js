import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { measureWav } from "../../../../lib/measure.js";
import { bundlePath, measureScriptPath } from "../../../../lib/runtime.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Static refs so NFT keeps the tarball + measure script with this lambda.
void bundlePath;
void measureScriptPath;

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = Number(process.env.RATE_LIMIT_ACOUSTICS_MEASURE_MAX) || 8;
/** Hard cap — refuse larger uploads before writing disk. */
const MAX_UPLOAD_BYTES = Number(process.env.ACOUSTICS_MAX_UPLOAD_BYTES) || 3 * 1024 * 1024;
/** Max concurrent Parselmouth jobs per isolate. */
const MAX_IN_FLIGHT = Number(process.env.ACOUSTICS_MAX_IN_FLIGHT) || 2;

const hits = new Map();
let inFlight = 0;

function clientIp(req) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "anon"
  );
}

function rateLimited(ip) {
  const now = Date.now();
  const key = ip || "anon";
  let bucket = hits.get(key);
  if (!bucket || now - bucket.start >= WINDOW_MS) {
    bucket = { start: now, count: 0 };
    hits.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count > MAX_PER_WINDOW;
}

function publicError(status, reason) {
  return NextResponse.json({ ok: false, reason }, { status });
}

async function writeTempWav(buf) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ac-wav-"));
  const file = path.join(dir, "take.wav");
  await fs.writeFile(file, buf);
  return { dir, file };
}

export async function POST(req) {
  // Fail closed: shared secret required on public worker
  const expected = process.env.ANALYSIS_WORKER_SECRET?.trim();
  if (!expected) {
    return publicError(503, "worker authentication not configured");
  }
  if (req.headers.get("x-analysis-secret") !== expected) {
    return publicError(401, "unauthorized");
  }

  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return publicError(429, "rate limit exceeded");
  }
  if (inFlight >= MAX_IN_FLIGHT) {
    return publicError(503, "worker busy");
  }

  let tmp = null;
  inFlight += 1;
  try {
    const form = await req.formData();
    const audio = form.get("audio");
    if (!audio || typeof audio.arrayBuffer !== "function") {
      return publicError(400, "audio required");
    }

    // Prefer Content-Length / Blob.size before buffering whole body when available
    const declared =
      typeof audio.size === "number" ? audio.size : Number(req.headers.get("content-length") || 0);
    if (declared > MAX_UPLOAD_BYTES) {
      return publicError(413, "audio too large");
    }

    let ctx = {};
    try {
      const raw = String(form.get("context") || "{}");
      if (raw.length > 16_384) {
        return publicError(400, "context too large");
      }
      ctx = JSON.parse(raw);
      if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) ctx = {};
    } catch {
      ctx = {};
    }

    const buf = Buffer.from(await audio.arrayBuffer());
    if (!buf.length) {
      return publicError(400, "empty audio");
    }
    if (buf.length > MAX_UPLOAD_BYTES) {
      return publicError(413, "audio too large");
    }

    tmp = await writeTempWav(buf);
    const measured = await measureWav(tmp.file, {
      speechStart: ctx.speechStart ?? null,
      speechEnd: ctx.speechEnd ?? null,
      vowelHint: ctx.vowelHint ?? null,
    });
    if (!measured.ok) {
      return publicError(422, measured.reason || "measure failed");
    }
    return NextResponse.json({
      ok: true,
      engine: measured.engine || "parselmouth",
      pitch: measured.pitch || null,
      intensity: measured.intensity || null,
      formants: measured.formants || null,
      via: measured.via || null,
    });
  } catch {
    return publicError(500, "internal error");
  } finally {
    inFlight = Math.max(0, inFlight - 1);
    if (tmp?.dir) {
      await fs.rm(tmp.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
