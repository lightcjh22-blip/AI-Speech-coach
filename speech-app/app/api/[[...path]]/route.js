/**
 * Catch-all API → Express app via web Request/Response handlers.
 * Grok Build publish host runs these (not a long-lived `node server.js`).
 * Keep this under app/api so the platform deploys Next serverless functions.
 */

import { ensureAihubIndexFromBundle } from "../../../lib/aihubInterview.js";
import {
  resolveAihubBundlePath,
  resolveFfmpegStaticPath,
} from "../../../lib/bundlePaths.js";
import { resolveParselmouthBundlePath } from "../../../lib/parselmouthRuntime.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "iad1";

// Static imports above force output file tracing to keep the tarball + ffmpeg
// binary next to this lambda (dynamic import of server.js alone does not).
void resolveAihubBundlePath;
void resolveFfmpegStaticPath;
void resolveParselmouthBundlePath;
void ensureAihubIndexFromBundle;

let secretChecked = false;
let aihubPrimed = false;
let expressApp = null;
let dispatchToExpress = null;
let assertSessionSecretAtBoot = null;

async function loadBackend() {
  if (expressApp) return;
  const serverMod = await import("../../../server.js");
  const adapterMod = await import("../../../lib/expressAdapter.js");
  const sessionMod = await import("../../../lib/session.js");
  expressApp = serverMod.app;
  dispatchToExpress = adapterMod.dispatchToExpress;
  assertSessionSecretAtBoot = sessionMod.assertSessionSecretAtBoot;
}

async function handle(request) {
  try {
    await loadBackend();
    if (!secretChecked) {
      assertSessionSecretAtBoot();
      secretChecked = true;
    }
    if (!aihubPrimed) {
      await ensureAihubIndexFromBundle().catch((err) => {
        console.warn("[api] aihub ensure", err?.message || err);
      });
      aihubPrimed = true;
    }
    return await dispatchToExpress(expressApp, request);
  } catch (err) {
    const code = err?.code || "";
    if (code === "SESSION_SECRET_MISSING" || code === "SESSION_SECRET_WEAK") {
      console.error("[api]", err.message);
      return Response.json(
        { error: "server misconfigured", code },
        { status: 503 }
      );
    }
    console.error("[api]", err);
    return Response.json(
      { error: "internal error", detail: String(err?.message || err) },
      { status: 500 }
    );
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
export const OPTIONS = handle;
