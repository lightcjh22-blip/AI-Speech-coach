/**
 * Catch-all API → Express app via web Request/Response handlers.
 * Grok Build publish host runs these (not a long-lived `node server.js`).
 * Keep this under app/api so the platform deploys Next serverless functions.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "iad1";

let secretChecked = false;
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
    return Response.json({ error: "internal error" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
export const HEAD = handle;
