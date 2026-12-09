/**
 * Catch-all API → Express app via web Request/Response handlers.
 * Grok Build publish host runs these (not a long-lived `node server.js`).
 */

import { app } from "../../../server.js";
import { dispatchToExpress } from "../../../lib/expressAdapter.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request) {
  return dispatchToExpress(app, request);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
export const HEAD = handle;
