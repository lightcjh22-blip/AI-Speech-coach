/**
 * Dedicated /api/health — proves App Router functions are deployed (not static SPA).
 * More specific than [[...path]], so it wins over the Express catch-all.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { providerStatusAsync } = await import("../../../lib/providers.js");
    const { ffmpegAvailable, resolveFfmpegBin } = await import("../../../lib/audio.js");
    const { ensureAihubIndexFromBundle } = await import("../../../lib/aihubInterview.js");
    const { resolveAihubBundlePath, resolveFfmpegStaticPath } = await import(
      "../../../lib/bundlePaths.js"
    );
    const {
      ensureParselmouthRuntime,
      resolveParselmouthBundlePath,
    } = await import("../../../lib/parselmouthRuntime.js");
    const providers = await providerStatusAsync();
    const aihub = await ensureAihubIndexFromBundle();
    const pmRt = await ensureParselmouthRuntime();
    const bundlePath = resolveAihubBundlePath();
    const ffStatic = resolveFfmpegStaticPath();
    return Response.json({
      ok: true,
      runtime: "next-app-router",
      providers,
      keys: providers.keys,
      ffmpeg: await ffmpegAvailable(),
      ffmpegBin: resolveFfmpegBin(),
      ffmpegStaticFound: Boolean(ffStatic),
      parselmouth: providers.parselmouth,
      parselmouthRuntime: pmRt,
      parselmouthBundleFound: Boolean(resolveParselmouthBundlePath()),
      formants: providers.formants,
      aihubIndex: {
        ready: aihub.ok,
        via: aihub.via || null,
        reason: aihub.reason || null,
        bundleFound: Boolean(bundlePath),
      },
      analysisWorker: Boolean(process.env.ANALYSIS_WORKER_URL?.trim()),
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
