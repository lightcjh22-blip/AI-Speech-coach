/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/api/**": [
      "./bundled/parselmouth-runtime.tgz",
      "./scripts/parselmouth_measure.py",
      "./lib/**",
    ],
  },
};

export default nextConfig;
