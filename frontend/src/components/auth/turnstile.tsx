"use client";

import { useEffect, useRef, useState } from "react";

import { useTheme } from "@/components/providers";

/**
 * Cloudflare Turnstile bot check for the sign-up form. Loaded only when the backend reports a site key
 * (GET /auth/options), so local development needs no keys. Usually invisible to real people: it shows a small
 * "Verifying..." box and only asks for a click when something looks automated.
 *
 * Tokens are single-use and expire after a few minutes, so the parent bumps `resetSignal` after every failed
 * attempt to get a fresh one.
 */

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId?: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT_URL;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error("Turnstile failed to load"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export function Turnstile({ siteKey, onToken, resetSignal }: { siteKey: string; onToken: (token: string | null) => void; resetSignal: number }) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [failed, setFailed] = useState(false);
  const { theme } = useTheme();
  const initialTheme = useRef(theme);

  useEffect(() => {
    onTokenRef.current = onToken;
  });

  useEffect(() => {
    if (resetSignal > 0 && widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
  }, [resetSignal]);

  useEffect(() => {
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !container.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(container.current, {
          sitekey: siteKey,
          action: "signup",
          theme: initialTheme.current,
          size: "flexible",
          callback: (token: string) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": () => onTokenRef.current(null),
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey]);

  return (
    <div>
      <div ref={container} className="min-h-[65px]" data-testid="turnstile" />
      {failed && (
        <p role="alert" className="mt-1 text-xs text-danger">
          The security check couldn&apos;t load. Turn off content blockers for this site or refresh the page.
        </p>
      )}
    </div>
  );
}
