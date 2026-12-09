import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Extra hosts a request may come from, for a preview behind a tunnel or a GitHub
// Codespaces port (see ALLOWED_ORIGINS in .env.example). Empty in production.
const extraOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The dev server matches host names without a port.
  allowedDevOrigins: extraOrigins.map((entry) => entry.replace(/:\d+$/, "")),
  experimental: {
    serverActions: { allowedOrigins: extraOrigins },
  },
  partialPrefetching: true,
  // The Docker image uses the self-contained server; `npm start` uses the normal one.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
