/** @type {import('next').NextConfig} */
const TRACE_ASSETS = [
  "./bundled/aihub-interview.tgz",
  "./bundled/parselmouth-runtime.tgz",
  "./node_modules/ffmpeg-static/**/*",
  "./scripts/parselmouth_measure.py",
];

const nextConfig = {
  poweredByHeader: false,
  // Keep native / binary packages out of the webpack bundle
  serverExternalPackages: ["express", "multer", "ffmpeg-static", "tar"],
  // Ship AI Hub tarball + ffmpeg binary with API lambdas (all key shapes)
  outputFileTracingIncludes: {
    "/api/health": TRACE_ASSETS,
    "/api/[[...path]]": TRACE_ASSETS,
    "/api/[...path]": TRACE_ASSETS,
    "/*": TRACE_ASSETS,
  },
  // Do not SPA-rewrite unknown paths to index.html — that masks missing /api
  // on static mis-deploys and breaks POST /api/*.
};

export default nextConfig;
