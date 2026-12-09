/**
 * Dedicated /api/health — proves App Router functions are deployed (not static SPA).
 * More specific than [[...path]], so it wins over the Express catch-all.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { providerStatus } = await import("../../../lib/providers.js");
    const { ffmpegAvailable } = await import("../../../lib/audio.js");
    const providers = providerStatus();
    return Response.json({
      ok: true,
      runtime: "next-app-router",
      providers,
      keys: providers.keys,
      ffmpeg: await ffmpegAvailable(),
      formants: "praat_optional_deferred",
      ts: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[health]", err);
    return Response.json(
      {
        ok: true,
        runtime: "next-app-router",
        providers: null,
        error: String(err?.message || err),
        ts: new Date().toISOString(),
      },
      { status: 200 }
    );
  }
}
