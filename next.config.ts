import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // App só local: sem cabeçalho que denuncie o framework.
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
