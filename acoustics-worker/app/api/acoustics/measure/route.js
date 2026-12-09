import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { measureWav } from "../../../../lib/measure.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Simple in-memory IP rate limit (per isolate). Keeps endpoint available. */
const hits = new Map();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = Number(process.env.RATE_LIMIT_ACOUSTICS_MEASURE_MAX) || 8;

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

async function writeTempWav(buf) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ac-wav-"));
  const file = path.join(dir, "take.wav");
  await fs.writeFile(file, buf);
  return { dir, file };
}

export async function POST(req) {
  // Optional shared secret — when set, must match. Endpoint stays open if unset.
  const expected = process.env.ANALYSIS_WORKER_SECRET?.trim();
  if (expected && req.headers.get("x-analysis-secret") !== expected) {
    return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "anon";
  if (rateLimited(ip)) {
    return NextResponse.json(
      { ok: false, reason: "acoustics measure rate limit exceeded" },
      { status: 429 }
    );
  }

  let tmp = null;
  try {
    const form = await req.formData();
    const audio = form.get("audio");
    if (!audio || typeof audio.arrayBuffer !== "function") {
      return NextResponse.json({ ok: false, reason: "audio required" }, { status: 400 });
    }
    let ctx = {};
    try {
      ctx = JSON.parse(String(form.get("context") || "{}"));
    } catch {
      ctx = {};
    }
    const buf = Buffer.from(await audio.arrayBuffer());
    if (!buf.length) {
      return NextResponse.json({ ok: false, reason: "empty audio" }, { status: 400 });
    }
    tmp = await writeTempWav(buf);
    const measured = await measureWav(tmp.file, ctx);
    if (!measured.ok) {
      return NextResponse.json(measured, { status: 422 });
    }
    return NextResponse.json({
      ok: true,
      engine: measured.engine || "parselmouth",
      pitch: measured.pitch || null,
      intensity: measured.intensity || null,
      formants: measured.formants || null,
      via: measured.via || null,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, reason: String(err.message || err) },
      { status: 500 }
    );
  } finally {
    if (tmp?.dir) {
      await fs.rm(tmp.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
