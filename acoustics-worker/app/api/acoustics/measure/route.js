import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { measureWav } from "../../../../lib/measure.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function writeTempWav(buf) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ac-wav-"));
  const file = path.join(dir, "take.wav");
  await fs.writeFile(file, buf);
  return { dir, file };
}

export async function POST(req) {
  const expected = process.env.ANALYSIS_WORKER_SECRET?.trim();
  if (expected && req.headers.get("x-analysis-secret") !== expected) {
    return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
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
