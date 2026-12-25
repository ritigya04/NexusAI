"use client";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex min-h-dvh flex-col items-start justify-center gap-3 px-8 sm:items-center">
      <h1 className="text-xl font-semibold">This page failed to load</h1>
      <p className="text-[13px] text-fg-muted">Something went wrong while rendering it. Try again, or reload the page.</p>
      <button onClick={reset} className="mt-2 rounded-md border border-line px-3 py-1.5 text-[13px] hover:bg-surface-2">Try again</button>
    </div>
  );
}
