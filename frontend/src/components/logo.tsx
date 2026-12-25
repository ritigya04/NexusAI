import { cn } from "@/lib/utils";

/** Four provenance-colored strands meeting at one node: sources converging into an answer. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("shrink-0", className)} aria-hidden>
      <path d="M3 4 L12 12" stroke="var(--docs)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M21 4 L12 12" stroke="var(--logs)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M3 20 L12 12" stroke="var(--incident)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M21 20 L12 12" stroke="var(--code)" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="12" r="3.2" fill="var(--fg)" />
    </svg>
  );
}
