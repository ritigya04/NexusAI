import type { NextConfig } from "next";

// The browser only ever talks to this Next.js origin. Requests to /api/v1/* are proxied server-side to
// FastAPI, so the session cookie is first-party (SameSite=Lax works) and the backend URL never needs to be
// exposed through a NEXT_PUBLIC_ variable.
const backendUrl = process.env.BACKEND_URL ?? "http://localhost:8000";
const dev = process.env.NODE_ENV !== "production";

// Content-Security-Policy. Everything is served from this origin (the API is proxied below), so scripts,
// styles, fonts and connections are limited to 'self', plus Cloudflare Turnstile's script and frame on the
// sign-up page (https://challenges.cloudflare.com). Next.js injects inline bootstrap scripts, which
// needs 'unsafe-inline' unless every page is rendered dynamically with a nonce; 'unsafe-eval' and
// websocket connections are added only in development for hot reload.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ""}`,
  "frame-src https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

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
          { key: "Content-Security-Policy", value: csp },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
