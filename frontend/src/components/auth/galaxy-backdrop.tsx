"use client";

import dynamic from "next/dynamic";

import { useTheme } from "@/components/providers";

// Loaded after the form has rendered, so the galaxy never delays first paint or input readiness.
const SpiralGalaxy = dynamic(() => import("./spiral-galaxy"), { ssr: false });

export function GalaxyBackdrop() {
  const { theme } = useTheme();
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-0 overflow-hidden">
      {/* Colors are read from CSS variables when drawing starts, so restart it when the theme changes. */}
      <SpiralGalaxy key={theme} />
    </div>
  );
}
