"use client";

import { Moon, Sun } from "lucide-react";

import { useTheme } from "@/components/providers";
import { cn } from "@/lib/utils";

/** Switches between Obsidian (dark) and Frost (light). Both icons render; CSS shows the right one, so the
    server-rendered markup matches the client whichever theme the inline script applied. */
export function ThemeToggle({ className, withLabel }: { className?: string; withLabel?: boolean }) {
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={cn(
        "inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-line bg-surface-glass px-2.5 text-[13px] text-fg-muted shadow-edge transition-colors hover:border-line-strong hover:text-fg sm:h-9 sm:min-w-9",
        className,
      )}
    >
      <Sun className="hidden h-4 w-4 dark:block" aria-hidden />
      <Moon className="h-4 w-4 dark:hidden" aria-hidden />
      {withLabel && (
        <>
          <span className="hidden dark:inline">Light theme</span>
          <span className="dark:hidden">Dark theme</span>
        </>
      )}
    </button>
  );
}
