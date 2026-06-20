/** @type {import('next').NextConfig} */
const nextConfig = {
  // Inspection images can be large; allow generous request bodies to the API routes.
  experimental: {
    serverActions: { bodySizeLimit: "12mb" },
  },
};

export default nextConfig;
