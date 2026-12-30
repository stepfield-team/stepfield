import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// Share root `.env.local` in local monorepo dev without overriding Docker/Coolify env vars.
if (!process.env.NEXT_PUBLIC_POSTHOG_KEY && typeof process.loadEnvFile === "function") {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    process.loadEnvFile(resolve(dir, "../../.env.local"));
  } catch {
    // `.env.local` is optional (e.g. Docker / production builds pass env vars directly).
  }
}

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  transpilePackages: ["@stepfield/ui"],
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://eu-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://eu.i.posthog.com/:path*",
      },
    ];
  },
};

export default nextConfig;
