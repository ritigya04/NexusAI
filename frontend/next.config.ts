import type { NextConfig } from "next";

// The browser only ever talks to this Next.js origin. Requests to /api/v1/* are proxied server-side to
// FastAPI, so the session cookie is first-party (SameSite=Lax works) and the backend URL never needs to be
// exposed through a NEXT_PUBLIC_ variable.
const backendUrl = process.env.BACKEND_URL ?? "http://localhost:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    // The rewrite proxy below closes a request after 30 s of silence by default. Chat answers stream
    // (and the backend sends SSE keep-alives every 10 s), but a slow model can still be quiet for a while.
    proxyTimeout: 300_000,
  },
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${backendUrl}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
