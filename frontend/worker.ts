/**
 * Cloudflare Worker entry: wraps the OpenNext build of the Next.js app.
 *
 * 1. /api/v1/* is forwarded to the FastAPI backend (BACKEND_URL). The browser only ever talks to this
 *    origin, so the session cookie stays first-party, exactly like the rewrite in next.config.ts locally.
 *    The visitor's IP and country (known only to Cloudflare) are added in X-Nexus-Client-IP and
 *    X-Nexus-Country with PROXY_SHARED_SECRET, so the backend's per-visitor rate limits and analytics see
 *    the real visitor instead of Cloudflare's address. Copies of those headers sent by the visitor are
 *    removed first, so they cannot be spoofed.
 * 2. Everything else is handled by Next.js (OpenNext).
 * 3. scheduled(): the keep-alive cron. Render's free instance sleeps after 15 idle minutes; a request every
 *    10 minutes keeps it awake. Once a day it also calls /health/ready, which touches PostgreSQL and Qdrant
 *    so the free Qdrant cluster is never idle long enough to be suspended.
 */

// The OpenNext output exists only after `opennextjs-cloudflare build`, so it cannot be type-checked here.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { default as nextHandler } from "./.open-next/worker.js";

interface Env {
  BACKEND_URL: string;
  PROXY_SHARED_SECRET?: string;
  ASSETS: { fetch: typeof fetch };
}

interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const TRUSTED_HEADERS = ["x-nexus-proxy-secret", "x-nexus-client-ip", "x-nexus-country"];
const DAILY_CRON = "17 3 * * *";

function backendUrl(env: Env, pathAndQuery: string): URL {
  return new URL(pathAndQuery, env.BACKEND_URL.replace(/\/+$/, "") + "/");
}

async function proxyApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  for (const name of TRUSTED_HEADERS) headers.delete(name);
  headers.delete("host");
  const ip = request.headers.get("cf-connecting-ip");
  const country = request.headers.get("cf-ipcountry");
  if (env.PROXY_SHARED_SECRET) {
    headers.set("x-nexus-proxy-secret", env.PROXY_SHARED_SECRET);
    if (ip) headers.set("x-nexus-client-ip", ip);
    if (country) headers.set("x-nexus-country", country);
  }
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", url.host);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  try {
    // Streams both ways: uploads go straight through and chat answers (SSE) arrive as they are written.
    return await fetch(backendUrl(env, url.pathname + url.search), {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: "manual",
    });
  } catch {
    return Response.json(
      { error: { code: "backend_unreachable", message: "The server is starting up or can't be reached. Try again in a minute.", details: null } },
      { status: 502 },
    );
  }
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/v1" || pathname.startsWith("/api/v1/")) return proxyApi(request, env);
    return nextHandler.fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const path = controller.cron === DAILY_CRON ? "/health/ready" : "/health";
    ctx.waitUntil(
      fetch(backendUrl(env, path), { headers: { "user-agent": "nexusai-keepalive" } })
        .then((r) => console.log(`keep-alive ${path}: ${r.status}`))
        .catch((e) => console.log(`keep-alive ${path} failed: ${e}`)),
    );
  },
};

export default worker;
