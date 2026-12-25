"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";

import { Logo } from "@/components/logo";

// three.js is large; load it only on the landing page, only in the browser.
const KnowledgeNetwork = dynamic(() => import("./knowledge-network"), { ssr: false, loading: () => <Fallback /> });

function Fallback() {
  return (
    <div className="flex h-full w-full items-center justify-center" aria-hidden>
      <Logo className="h-40 w-40 opacity-60" />
    </div>
  );
}

let webglCache: boolean | null = null;
function webglAvailable(): boolean {
  if (webglCache === null) {
    try {
      const canvas = document.createElement("canvas");
      webglCache = Boolean(window.WebGLRenderingContext && (canvas.getContext("webgl2") || canvas.getContext("webgl")));
    } catch {
      webglCache = false;
    }
  }
  return webglCache;
}

const noop = () => () => undefined;
const reducedQuery = "(prefers-reduced-motion: reduce)";

function subscribeReduced(onChange: () => void) {
  const media = window.matchMedia(reducedQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function HeroVisual() {
  const webgl = useSyncExternalStore(noop, webglAvailable, () => false);
  const reduced = useSyncExternalStore(subscribeReduced, () => window.matchMedia(reducedQuery).matches, () => false);
  if (!webgl) return <Fallback />;
  return <KnowledgeNetwork reducedMotion={reduced} />;
}
