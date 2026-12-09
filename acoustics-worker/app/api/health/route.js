import { NextResponse } from "next/server";
import { bundlePath, ensurePython } from "../../../lib/runtime.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const bundle = bundlePath();
  let pm = { ok: false, reason: "not_checked" };
  try {
    pm = await ensurePython();
  } catch (err) {
    pm = { ok: false, reason: String(err.message || err) };
  }
  return NextResponse.json({
    ok: true,
    service: "speech-acoustics",
    parselmouth: Boolean(pm.ok),
    formants: pm.ok ? "parselmouth_ready" : "praat_or_parselmouth_required",
    runtimeVia: pm.via || null,
    bundleFound: Boolean(bundle),
    reason: pm.ok ? null : pm.reason || null,
    ts: new Date().toISOString(),
  });
}
