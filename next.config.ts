import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // App só local: sem cabeçalho que denuncie o framework.
  poweredByHeader: false,
  // GramJS usa módulos do Node: roda direto do node_modules, sem empacotar.
  serverExternalPackages: ["telegram"],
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
