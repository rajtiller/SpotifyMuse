import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "cheerio"],
  // Pin the project root, so a lockfile in a parent folder isn't picked up instead.
  turbopack: { root: process.cwd() },
};

export default nextConfig;
