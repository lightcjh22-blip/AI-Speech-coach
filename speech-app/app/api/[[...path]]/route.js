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
  if (!secretChecked) {
    assertSessionSecretAtBoot();
    secretChecked = true;
  }
  return dispatchToExpress(app, request);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
export const HEAD = handle;
