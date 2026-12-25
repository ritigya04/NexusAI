/**
 * Cookie-free usage tracker for the owner's Insights page.
 *
 * - Sends page views (and uncaught-error counts) to /api/v1/analytics/events as they happen.
 * - Respects Do Not Track and Global Privacy Control: nothing is sent at all.
 * - Uses a random id kept in sessionStorage to group one tab's page views into a "visit". It is forgotten
 *   when the tab closes. No cookies, no localStorage, no fingerprinting beyond what the server hashes.
 * - The referrer is sent only on the first page of a visit, reduced to its host name.
 * - Device and OS are worked out here because the browser knows things the server cannot see (iPads that
 *   report a Mac user-agent, User-Agent Client Hints on Chromium).
 */

export type DeviceInfo = { device: "phone" | "tablet" | "desktop"; os: string; browser: string };

type QueuedEvent = { name: "page_view" | "client_error"; path: string; session_id: string; referrer?: string; kind?: string } & Partial<DeviceInfo>;

const ENDPOINT = "/api/v1/analytics/events";
const SESSION_KEY = "nexus-visit";
const queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let errorsSent = 0;

export function trackingAllowed(nav: Navigator = navigator): boolean {
  const n = nav as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  if (n.globalPrivacyControl) return false;
  if (n.doNotTrack === "1" || n.msDoNotTrack === "1") return false;
  if (n.webdriver) return false; // automated browsers
  return true;
}

/** Classify the current browser. `ua`, `platform` and `touchPoints` are parameters so tests can pass them. */
export function classifyDevice(ua: string, touchPoints = 0, uaDataPlatform?: string, uaDataMobile?: boolean): DeviceInfo {
  const u = ua.toLowerCase();
  const p = (uaDataPlatform ?? "").toLowerCase();
  let os = "other";
  let device: DeviceInfo["device"] = "desktop";

  // iPadOS 13+ Safari reports a Mac user-agent; a Mac with a touch screen does not exist, so touch means iPad.
  const ipadAsMac = u.includes("macintosh") && touchPoints > 1;
  if (u.includes("ipad") || ipadAsMac) {
    os = "ipados";
    device = "tablet";
  } else if (u.includes("iphone") || u.includes("ipod")) {
    os = "ios";
    device = "phone";
  } else if (u.includes("android") || p === "android") {
    os = "android";
    device = u.includes("mobile") || uaDataMobile ? "phone" : "tablet";
  } else if (u.includes("cros") || p === "chrome os" || p === "chromeos") {
    os = "chromeos";
  } else if (u.includes("windows") || p === "windows") {
    os = "windows";
  } else if (u.includes("mac os x") || u.includes("macintosh") || p === "macos") {
    os = "macos";
  } else if (u.includes("linux") || p === "linux") {
    os = "linux";
  }

  let browser = "other";
  if (u.includes("samsungbrowser")) browser = "samsung";
  else if (/edg(a|ios)?\//.test(u)) browser = "edge";
  else if (u.includes("opr/") || u.includes("opera")) browser = "opera";
  else if (u.includes("firefox/") || u.includes("fxios/")) browser = "firefox";
  else if (u.includes("chrome/") || u.includes("crios/")) browser = "chrome";
  else if (u.includes("safari/")) browser = "safari";

  return { device, os, browser };
}

function currentDevice(): DeviceInfo {
  const n = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } };
  return classifyDevice(navigator.userAgent, navigator.maxTouchPoints ?? 0, n.userAgentData?.platform, n.userAgentData?.mobile);
}

/** Host name of an external referrer, or undefined for same-site and direct visits. */
export function externalReferrer(referrer: string, ownHost: string): string | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    return host && host !== ownHost.toLowerCase() ? host : undefined;
  } catch {
    return undefined;
  }
}

function visit(): { id: string; isNew: boolean } {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return { id: existing, isNew: false };
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem(SESSION_KEY, id);
    return { id, isNew: true };
  } catch {
    return { id: "nostorage", isNew: false };
  }
}

function flush() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!queue.length) return;
  const body = JSON.stringify({ events: queue.splice(0, 20) });
  const blob = new Blob([body], { type: "application/json" });
  // sendBeacon survives the page closing; fetch with keepalive is the fallback.
  if (!(navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, blob))) {
    void fetch(ENDPOINT, { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => undefined);
  }
  if (queue.length) flush();
}

function enqueue(event: QueuedEvent) {
  // Sent almost immediately (events from the same moment share one request). Waiting longer loses the
  // first page view, and with it the referrer, whenever the visitor opens another page by a full load.
  queue.push(event);
  if (queue.length >= 10) flush();
  else if (!timer) timer = setTimeout(flush, 300);
}

export function trackPageView(path: string) {
  if (typeof window === "undefined" || !trackingAllowed() || path.startsWith("/owner")) return;
  const v = visit();
  enqueue({
    name: "page_view",
    path,
    session_id: v.id,
    referrer: v.isNew ? externalReferrer(document.referrer, location.hostname) : undefined,
    ...currentDevice(),
  });
}

export function trackError(kind: "js_error" | "unhandled_rejection") {
  if (typeof window === "undefined" || !trackingAllowed() || errorsSent >= 5) return;
  errorsSent += 1;
  enqueue({ name: "client_error", path: location.pathname, session_id: visit().id, kind, ...currentDevice() });
}

let listenersInstalled = false;

export function installAnalyticsListeners() {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
  window.addEventListener("error", () => trackError("js_error"));
  window.addEventListener("unhandledrejection", () => trackError("unhandled_rejection"));
}
