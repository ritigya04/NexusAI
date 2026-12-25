"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A compact single-choice control (radio group semantics) for filters such as a date range or a view. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; title?: string }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex rounded-lg border border-line bg-surface-glass p-0.5 shadow-edge", className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] whitespace-nowrap transition-colors sm:h-8",
              active ? "bg-accent/12 text-accent shadow-[inset_0_0_0_1px_var(--accent-soft)]" : "text-fg-muted hover:text-fg",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
