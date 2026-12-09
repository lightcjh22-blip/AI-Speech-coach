/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["express", "multer"],
  async rewrites() {
    return {
      // Serve vanilla UI at "/" without a React page (API stays on App Router).
      beforeFiles: [{ source: "/", destination: "/index.html" }],
    };
  },
};

export default nextConfig;
