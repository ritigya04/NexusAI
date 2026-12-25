import type { ReactNode } from "react";

import { cn, provenanceOf } from "@/lib/utils";

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const tones: Record<Tone, string> = {
  neutral: "text-fg-muted border-line bg-surface-2/60",
  accent: "text-accent border-accent/35 bg-accent/10",
  success: "text-success border-success/35 bg-success/10",
  warning: "text-warning border-warning/35 bg-warning/10",
  danger: "text-danger border-danger/35 bg-danger/10",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

const statusTone: Record<string, Tone> = {
  ready: "success",
  completed: "success",
  resolved: "success",
  queued: "neutral",
  processing: "accent",
  running: "accent",
  investigating: "accent",
  awaiting_approval: "warning",
  mitigated: "warning",
  open: "danger",
  failed: "danger",
  cancelled: "neutral",
};

export function StatusBadge({ status }: { status: string }) {
  const tone = statusTone[status] ?? "neutral";
  const live = status === "processing" || status === "running" || status === "investigating";
  return (
    <Badge tone={tone}>
      <span aria-hidden className="relative flex h-1.5 w-1.5">
        {live && (
          <span className="absolute inset-0 rounded-full bg-current motion-safe:animate-[nexus-pulse-ring_1.6s_ease-out_infinite]" />
        )}
        <span className="relative h-1.5 w-1.5 rounded-full bg-current shadow-[0_0_6px_currentColor]" />
      </span>
      {status.replace("_", " ")}
    </Badge>
  );
}

const sevTone: Record<string, Tone> = { sev1: "danger", sev2: "danger", sev3: "warning", sev4: "neutral" };

export function SeverityBadge({ severity }: { severity: string }) {
  return (
    <Badge tone={sevTone[severity] ?? "neutral"} className="rounded-md font-semibold tracking-wide">
      {severity.toUpperCase()}
    </Badge>
  );
}

const provenanceClass = {
  docs: "text-docs border-docs/40 bg-docs/10 shadow-[0_0_10px_-4px_var(--docs)]",
  logs: "text-logs border-logs/40 bg-logs/10 shadow-[0_0_10px_-4px_var(--logs)]",
  incident: "text-incident border-incident/40 bg-incident/10 shadow-[0_0_10px_-4px_var(--incident)]",
  code: "text-code border-code/40 bg-code/10 shadow-[0_0_10px_-4px_var(--code)]",
};

/** An evidence id chip, colored by where the evidence came from. */
export function EvidenceChip({ id, onClick }: { id: string; onClick?: () => void }) {
  const cls = cn(
    "inline-flex h-5 items-center rounded-md border px-1.5 font-mono text-[11px] leading-none",
    provenanceClass[provenanceOf(id)],
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "hover:brightness-125")} aria-label={`Show evidence ${id}`}>
      {id}
    </button>
  ) : (
    <span className={cls}>{id}</span>
  );
}
