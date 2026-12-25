"use client";

import { AlertTriangle, Check, Circle, Loader2, MinusCircle, PauseCircle } from "lucide-react";

import type { AgentRun } from "@/lib/types";
import { cn, formatMs } from "@/lib/utils";

/** The investigation graph, in execution order. github_context runs only when a repository is linked. */
export const NODES: { node: string; label: string }[] = [
  { node: "parse_logs", label: "Parse logs" },
  { node: "plan", label: "Plan searches" },
  { node: "search_knowledge", label: "Search documentation" },
  { node: "search_incidents", label: "Find similar incidents" },
  { node: "github_context", label: "Read recent commits" },
  { node: "evaluate", label: "Evaluate evidence" },
  { node: "await_approval", label: "Human approval" },
  { node: "execute_actions", label: "Execute approved actions" },
  { node: "finalize", label: "Save report" },
];

export function RunTimeline({ run }: { run: AgentRun }) {
  const done = new Map(run.steps.map((s) => [s.node, s]));
  const active = run.status === "running" || run.status === "queued";
  const lastIndex = Math.max(-1, ...run.steps.map((s) => NODES.findIndex((n) => n.node === s.node)));
  const terminal = ["completed", "failed", "cancelled"].includes(run.status);

  return (
    <ol className="relative space-y-0">
      {NODES.map((n, idx) => {
        const step = done.get(n.node);
        const isWaiting = run.status === "awaiting_approval" && n.node === "await_approval";
        const isCurrent = active && !step && idx === lastIndex + 1;
        const skipped = !step && (terminal || idx < lastIndex) && !isWaiting;
        let icon = <Circle className="h-3.5 w-3.5 text-fg-subtle" />;
        if (step?.status === "completed") icon = <Check className="h-3.5 w-3.5 text-success" />;
        else if (step?.status === "failed") icon = <AlertTriangle className="h-3.5 w-3.5 text-danger" />;
        else if (step?.status === "skipped") icon = <MinusCircle className="h-3.5 w-3.5 text-fg-subtle" />;
        else if (isWaiting) icon = <PauseCircle className="h-3.5 w-3.5 text-warning" />;
        else if (isCurrent) icon = <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />;
        return (
          <li key={n.node} className={cn("relative flex gap-3 pb-3 last:pb-0", skipped && "opacity-40")}>
            {idx < NODES.length - 1 && <span aria-hidden className="absolute top-5 bottom-0 left-[6.5px] w-px bg-line" />}
            <span className="relative mt-0.5 flex h-4 w-3.5 items-center justify-center bg-surface">{icon}</span>
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline gap-2 text-[13px]">
                <span className={cn(step || isCurrent || isWaiting ? "text-fg" : "text-fg-muted")}>{n.label}</span>
                {step && <span className="text-[11px] text-fg-subtle tabular-nums">{formatMs(step.duration_ms)}</span>}
              </p>
              {step?.summary && <p className="text-xs text-fg-muted">{step.summary}</p>}
              {isWaiting && <p className="text-xs text-warning">Waiting for a person to review the proposed actions.</p>}
              {skipped && !step && <p className="text-xs text-fg-subtle">Not needed for this run</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
