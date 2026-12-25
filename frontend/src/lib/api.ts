/**
 * Typed client for the NexusAI API. All requests go to the same origin (/api/v1/...), which Next.js
 * rewrites to FastAPI. The httpOnly session cookie is sent automatically; JavaScript never sees it.
 */

import { hardNavigate } from "@/lib/utils";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

function buildUrl(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  }
  const qs = params.toString();
  return `/api/v1${path}${qs ? `?${qs}` : ""}`;
}

let redirecting = false;

async function handleUnauthorized(): Promise<void> {
  if (typeof window === "undefined" || redirecting) return;
  const path = window.location.pathname;
  if (["/login", "/register", "/forgot-password", "/reset-password", "/", "/features", "/privacy"].includes(path)) return;
  redirecting = true;
  // Clear a stale cookie first, otherwise the route guard would bounce /login back to the app.
  await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => undefined);
  hardNavigate(`/login?next=${encodeURIComponent(path)}`);
}

export async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    const err = body?.error;
    if (err?.message) return new ApiError(res.status, err.code ?? "error", err.message, err.details);
  } catch {
    /* non-JSON error body */
  }
  if (res.status >= 500) {
    return new ApiError(res.status, "server_error", "The server could not complete the request. Try again.");
  }
  return new ApiError(res.status, "http_error", `Request failed with status ${res.status}`);
}

export async function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; query?: Query; form?: FormData; signal?: AbortSignal } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(buildUrl(path, options.query), {
      method,
      credentials: "same-origin",
      headers: options.form ? undefined : options.body !== undefined ? { "Content-Type": "application/json" } : {},
      body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      signal: options.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "Cannot reach the NexusAI server. Check that the backend is running.");
  }
  if (!res.ok) {
    const err = await parseError(res);
    // Only an invalid or expired session signs the user out. Other failures (a rejected GitHub token, a
    // wrong current password) must stay on the page and show their message.
    if (res.status === 401 && err.code === "unauthenticated" && !path.startsWith("/auth/")) {
      void handleUnauthorized();
    }
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>("GET", path, { query, signal }),
  post: <T>(path: string, body?: unknown, query?: Query) => request<T>("POST", path, { body, query }),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, { body }),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, { body }),
  delete: <T = void>(path: string) => request<T>("DELETE", path),
  upload: <T>(path: string, form: FormData) => request<T>("POST", path, { form }),
};

export interface SseEvent {
  event: string;
  data: unknown;
}

/** Parse a text/event-stream body incrementally. */
export async function* readSse(res: Response): AsyncGenerator<SseEvent> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (data.length) {
        try {
          yield { event, data: JSON.parse(data.join("\n")) };
        } catch {
          yield { event, data: data.join("\n") };
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}
