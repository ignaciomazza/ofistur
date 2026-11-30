// next.config.ts
import { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  skipMiddlewareUrlNormalize: true,
  distDir:
    process.env.OFISTUR_WEBSITES_LOCAL_BUILD === "1"
      ? ".cache/next-websites-local"
      : process.env.OFISTUR_GROUPS_LOCAL_BUILD === "1"
        ? ".cache/next-groups-local"
        : ".next",
  webpack(config, { dev }) {
    if (dev) {
      const ignored = config.watchOptions?.ignored;
      const cachePattern = String.raw`[\\/]\.(?:cache|local)(?:[\\/]|$)`;
      config.watchOptions = {
        ...config.watchOptions,
        ignored:
          ignored instanceof RegExp
            ? new RegExp(`(?:${ignored.source})|${cachePattern}`, ignored.flags)
            : [
                ...(Array.isArray(ignored) ? ignored : ignored ? [ignored] : []),
                "**/.cache/**",
                "**/.local/**",
              ],
      };
    }
    return config;
  },
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Authorization",
            value: "Bearer YOUR_TOKEN", // Ajustar de acuerdo al sistema de autenticación.
          },
        ],
      },
    ];
  },
  typescript: {
    ignoreBuildErrors: false,
  },
};

export default withWorkflow(nextConfig);
