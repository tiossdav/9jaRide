import type { NextConfig } from "next";

// The site is plain pages with a little client-side interaction, so it is built to static files (the "out" folder)
// and served by nginx: nothing to keep running, nothing to attack, and it loads fast.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  poweredByHeader: false,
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
