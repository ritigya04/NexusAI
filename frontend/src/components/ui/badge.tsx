import type { ReactNode } from "react";

import { cn, provenanceOf } from "@/lib/utils";

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const tones: Record<Tone, string> = {
  neutral: "text-fg-muted border-line",
  accent: "text-accent border-accent/40",
  success: "text-success border-success/40",
  warning: "text-warning border-warning/40",
  danger: "text-danger border-danger/40",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-sm border px-1.5 text-[11px] font-medium whitespace-nowrap",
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
  const live = status === "processing" || status === "running";
  return (
    <Badge tone={tone}>
      <span
        aria-hidden
        className={cn("h-1.5 w-1.5 rounded-full bg-current", live && "animate-pulse")}
      />
      {status.replace("_", " ")}
    </Badge>
  );
}

const sevTone: Record<string, Tone> = { sev1: "danger", sev2: "danger", sev3: "warning", sev4: "neutral" };

export function SeverityBadge({ severity }: { severity: string }) {
  return <Badge tone={sevTone[severity] ?? "neutral"}>{severity.toUpperCase()}</Badge>;
}

const provenanceClass = {
  docs: "text-docs border-docs/40 bg-docs/5",
  logs: "text-logs border-logs/40 bg-logs/5",
  incident: "text-incident border-incident/40 bg-incident/5",
  code: "text-code border-code/40 bg-code/5",
};

/** An evidence id chip, colored by where the evidence came from. */
export function EvidenceChip({ id, onClick }: { id: string; onClick?: () => void }) {
  const cls = cn(
    "inline-flex h-[18px] items-center rounded-sm border px-1 font-mono text-[11px] leading-none",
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
