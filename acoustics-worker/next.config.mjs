/** @type {import('next').NextConfig} */
const TRACE_ASSETS = [
  "./bundled/parselmouth-runtime.tgz",
  "./scripts/parselmouth_measure.py",
  "./lib/**",
];

const nextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["tar"],
  // Explicit route keys — "/api/**" alone did not ship the tarball on publish.
  outputFileTracingIncludes: {
    "/api/health": TRACE_ASSETS,
    "/api/acoustics/measure": TRACE_ASSETS,
    "/api/[...path]": TRACE_ASSETS,
    "/*": TRACE_ASSETS,
  },
};

export default nextConfig;
