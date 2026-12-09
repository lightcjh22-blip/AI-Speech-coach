/**
 * Dedicated /api/health — proves App Router functions are deployed (not static SPA).
 * Public payload is intentionally minimal (no key flags, paths, or layout).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    ok: true,
    runtime: "next-app-router",
    accessCodeRequired: Boolean(process.env.SPEECH_ACCESS_CODE?.trim()),
    ts: new Date().toISOString(),
  });
}
