import type { NextConfig } from "next";

const FASTAPI_INTERNAL_URL = (process.env.FASTAPI_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/**": ["./src/data/v2/**/*.json"],
  },
  async headers() {
    return [
      {
        source: "/catalog-bundles/manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=60, s-maxage=300, stale-while-revalidate=3600",
          },
        ],
      },
      {
        source: "/catalog-bundles/:version/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${FASTAPI_INTERNAL_URL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
