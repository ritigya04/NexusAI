"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useTheme } from "@/components/providers";

import { pointer } from "./pointer";

/**
 * Full-viewport background for the landing hero: the orbital knowledge graph over soft nebula glows.
 *
 * - Scroll-linked fade: fully visible at the top, fading out as the "How an answer is built" section rises
 *   into view, and back in when scrolling up. Opacity and a small scale are written straight to the DOM in a
 *   requestAnimationFrame, so scrolling never re-renders React.
 * - When fully faded the WebGL loop stops (frameloop "never"), so it costs nothing further down the page.
 * - Interactive: the graph follows the pointer even though the layer itself ignores clicks, because the
 *   pointer is read from window events rather than from the canvas.
 * - A light 1px blur keeps it in the background behind the headline.
 */

const KnowledgeNetwork = dynamic(() => import("./knowledge-network"), { ssr: false });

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

export function LandingBackdrop({ fadeTargetId }: { fadeTargetId: string }) {
  const layer = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const webgl = useSyncExternalStore(noop, webglAvailable, () => false);
  const reduced = useSyncExternalStore(subscribeReduced, () => window.matchMedia(reducedQuery).matches, () => false);
  const { theme } = useTheme();

  useEffect(() => {
    let frame = 0;
    let wasPaused = false;
    const update = () => {
      frame = 0;
      const el = layer.current;
      const target = document.getElementById(fadeTargetId);
      if (!el || !target) return;
      const vh = window.innerHeight;
      // 0 while the next section is below the fold, 1 once its top reaches 30% of the viewport.
      const top = target.getBoundingClientRect().top;
      const p = Math.min(1, Math.max(0, (vh - top) / (vh * 0.7)));
      const eased = p * p * (3 - 2 * p);
      el.style.opacity = String(1 - eased);
      el.style.transform = `scale(${1 + eased * 0.06})`;
      const nowPaused = eased >= 0.999;
      if (nowPaused !== wasPaused) {
        wasPaused = nowPaused;
        setPaused(nowPaused);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onPointer = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    window.addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("pointermove", onPointer);
    };
  }, [fadeTargetId]);

  return (
    <div ref={layer} aria-hidden className="pointer-events-none fixed inset-0 z-0 origin-center will-change-[opacity,transform]">
      {/* Nebula: static radial glows behind each evidence cluster. No animation, no blur filter. */}
      <div className="absolute inset-0 opacity-60 lg:opacity-90 dark:opacity-100">
        <div className="absolute top-[8%] right-[30%] h-[44vmax] w-[44vmax] rounded-full bg-[radial-gradient(circle,rgb(56_189_248/0.26),transparent_62%)]" />
        <div className="absolute top-[4%] right-[-2%] h-[42vmax] w-[42vmax] rounded-full bg-[radial-gradient(circle,rgb(251_191_36/0.2),transparent_62%)]" />
        <div className="absolute top-[50%] right-[26%] h-[38vmax] w-[38vmax] rounded-full bg-[radial-gradient(circle,rgb(251_113_133/0.18),transparent_62%)]" />
        <div className="absolute top-[44%] right-[-6%] h-[40vmax] w-[40vmax] rounded-full bg-[radial-gradient(circle,rgb(52_211_153/0.18),transparent_62%)]" />
        <div className="absolute top-[26%] right-[14%] h-[34vmax] w-[34vmax] rounded-full bg-[radial-gradient(circle,rgb(165_180_252/0.18),transparent_62%)]" />
      </div>
      {webgl && (
        <div className="absolute inset-0 opacity-45 blur-[1.5px] lg:opacity-100 lg:blur-[1px]">
          {/* Colors are read from CSS variables when the scene is built, so remount it when the theme changes. */}
          <KnowledgeNetwork key={theme} reducedMotion={reduced} paused={paused} />
        </div>
      )}
      {/* Keeps the headline column readable where the graph and the text meet. */}
      <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,var(--bg)_0%,color-mix(in_srgb,var(--bg)_70%,transparent)_30%,transparent_58%)] lg:block" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-[linear-gradient(transparent,var(--bg))]" />
    </div>
  );
}
