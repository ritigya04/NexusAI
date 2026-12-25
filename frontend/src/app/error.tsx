"use client";

import { RotateCcw } from "lucide-react";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div role="alert" className="glass w-full max-w-md space-y-4 rounded-2xl border-danger/30 px-7 py-9 text-center">
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">This page failed to load</h1>
        <p className="text-sm text-fg-muted">Something went wrong while rendering it. Try again, or reload the page.</p>
        <button onClick={reset} className="inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-4 text-sm font-medium hover:border-line-strong">
          <RotateCcw className="h-4 w-4" aria-hidden /> Try again
        </button>
      </div>
    </div>
  );
}
