"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** An on/off switch (role="switch"). The thumb is positioned with explicit offsets inside a fixed-size track,
    so it can never leave the track whatever the font size or zoom level. */
export function Switch({ checked, onChange, children, className }: { checked: boolean; onChange: (v: boolean) => void; children?: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn("inline-flex h-11 shrink-0 items-center gap-2.5 rounded-md px-2 text-[13px] text-fg-muted transition-colors hover:text-fg sm:h-9", className)}
    >
      <span
        aria-hidden
        className={cn(
          "relative box-border inline-block h-5 w-9 shrink-0 rounded-full border transition-[background-color,border-color,box-shadow] duration-200",
          checked ? "border-accent/70 bg-accent/35 shadow-[0_0_12px_-2px_var(--accent)]" : "border-line-strong bg-surface-2",
        )}
      >
        <span
          className={cn(
            "absolute top-1/2 left-[3px] h-3.5 w-3.5 -translate-y-1/2 rounded-full shadow-sm transition-transform duration-200",
            checked ? "translate-x-[14px] bg-accent" : "translate-x-0 bg-fg-subtle",
          )}
        />
      </span>
      {children}
    </button>
  );
}
