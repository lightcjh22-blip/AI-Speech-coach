import { NextResponse } from "next/server";
import {
  bundleFound,
  bundlePath,
  ensurePython,
} from "../../../lib/runtime.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Static refs so NFT keeps the tarball + script next to this lambda.
void bundlePath;
void bundleFound;

/**
 * Health: prefer cheap probes. Only extract runtime when already cached
 * or when ?ready=1 is passed (avoid unpacking ~38MB on every public GET).
 */
export async function GET(req) {
  const url = new URL(req.url);
  const wantReady = url.searchParams.get("ready") === "1";
  const found = bundleFound();

  let pm = {
    ok: false,
    via: null,
    reason: found ? "runtime_not_extracted_yet" : "runtime_bundle_missing",
  };

  if (wantReady || found) {
    try {
      // If bundle missing, ensurePython returns quickly with same reason.
      // If found, extract once into /tmp.
      if (wantReady || found) {
        const ready = await ensurePython();
        pm = {
          ok: Boolean(ready.ok),
          via: ready.via || null,
          reason: ready.ok ? null : sanitizeReason(ready.reason),
        };
      }
    } catch {
      pm = { ok: false, via: null, reason: "runtime_probe_failed" };
    }
  }

  return NextResponse.json({
    ok: true,
    service: "speech-acoustics",
    parselmouth: Boolean(pm.ok),
    formants: pm.ok ? "parselmouth_ready" : "praat_or_parselmouth_required",
    runtimeVia: pm.via,
    bundleFound: found,
    reason: pm.ok ? null : pm.reason,
    ts: new Date().toISOString(),
  });
}

function sanitizeReason(reason) {
  const s = String(reason || "unavailable");
  // Never echo paths or env details
  if (/[/\\]/.test(s) || s.length > 80) return "runtime_unavailable";
  return s;
}
