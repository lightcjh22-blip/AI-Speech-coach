/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["express", "multer"],
  // Do not SPA-rewrite unknown paths to index.html — that masks missing /api
  // on static mis-deploys and breaks POST /api/*.
};

export default nextConfig;
