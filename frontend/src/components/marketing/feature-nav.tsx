"use client";

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/** Pill navigation for the features page; highlights the section currently in view. */
export function FeatureNav({ items }: { items: { id: string; title: string }[] }) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    items.forEach((i) => {
      const el = document.getElementById(i.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [items]);
  return (
    // A full-bleed frosted strip below the header, so cards scroll underneath it instead of showing through.
    <nav aria-label="Features" className="sticky top-16 z-30 mb-10 border-b border-line bg-[color-mix(in_srgb,var(--bg)_78%,transparent)] backdrop-blur-xl mx-[calc(50%-50vw)] w-screen">
      <ul className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-3 sm:flex-wrap sm:justify-center sm:px-8">
        {items.map((f) => {
          const on = f.id === active;
          return (
            <li key={f.id}>
              <a href={`#${f.id}`} aria-current={on ? "true" : undefined}
                className={cn(
                  "inline-flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] whitespace-nowrap transition-[color,border-color,box-shadow,background-color]",
                  on ? "border-accent/50 bg-accent/10 text-fg shadow-[0_0_20px_-8px_var(--accent)]" : "border-line bg-surface-2/60 text-fg-muted hover:text-fg",
                )}>
                {on && <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_6px_var(--accent)]" aria-hidden />}
                {f.title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
