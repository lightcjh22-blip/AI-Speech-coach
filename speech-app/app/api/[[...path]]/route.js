/**
 * Catch-all API → Express app via web Request/Response handlers.
 * Grok Build publish host runs these (not a long-lived `node server.js`).
 */

import { app } from "../../../server.js";
import { dispatchToExpress } from "../../../lib/expressAdapter.js";
import { assertSessionSecretAtBoot } from "../../../lib/session.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let secretChecked = false;

async function handle(request) {
  try {
    if (!secretChecked) {
      assertSessionSecretAtBoot();
      secretChecked = true;
    }
    return await dispatchToExpress(app, request);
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
