"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import type { AgentRun, ProposedAction } from "@/lib/types";

export function ActionCard({ action }: { action: ProposedAction }) {
  return (
    <div className="space-y-2 rounded-md border border-line px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Badge tone="accent">Create GitHub issue</Badge>
        <span className="font-mono text-xs text-code">{action.repo}</span>
        {action.status !== "proposed" && (
          <Badge tone={action.status === "executed" ? "success" : action.status === "failed" ? "danger" : "neutral"}>{action.status}</Badge>
        )}
        {action.result && (
          <a href={action.result.html_url} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs text-accent hover:underline">
            #{action.result.number} <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      <p className="text-[13px] font-medium">{action.title}</p>
      <pre className="max-h-40 overflow-y-auto rounded bg-surface-2 p-2 font-sans text-xs whitespace-pre-wrap text-fg-muted">{action.body}</pre>
      {action.error && <p className="text-xs text-danger">{action.error}</p>}
    </div>
  );
}

/** Human-in-the-loop gate: nothing external happens until a member approves specific actions. */
export function ApprovalPanel({ run, onDecided, canDecide }: { run: AgentRun; onDecided: () => void; canDecide: boolean }) {
  const { notify } = useToast();
  const [selected, setSelected] = useState<string[]>(run.proposed_actions.map((a) => a.id));
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  async function decide(approve: boolean) {
    setBusy(true);
    try {
      await api.post(`/agents/runs/${run.id}/approval`, { approved_action_ids: approve ? selected : [], comment: comment || null });
      notify(approve && selected.length ? "Approved. Executing selected actions." : "Proposed actions rejected.");
      onDecided();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-4">
      <div>
        <p className="text-[13px] font-semibold">The agent proposes {run.proposed_actions.length === 1 ? "an action" : "actions"} that change data outside NexusAI</p>
        <p className="text-xs text-fg-muted">Review each one. Only the actions you select are executed; the rest are recorded as rejected.</p>
      </div>
      {run.proposed_actions.map((a) => (
        <label key={a.id} className="flex gap-3">
          <input
            type="checkbox"
            className="mt-3 accent-[var(--accent)]"
            checked={selected.includes(a.id)}
            disabled={!canDecide}
            onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))}
          />
          <div className="flex-1"><ActionCard action={a} /></div>
        </label>
      ))}
      {canDecide ? (
        <>
          <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional note for the audit log" aria-label="Approval note" />
          <div className="flex justify-end gap-2">
            <Button onClick={() => void decide(false)} loading={busy}>Reject all</Button>
            <Button variant="primary" onClick={() => void decide(true)} loading={busy} disabled={!selected.length}>
              Approve {selected.length} selected
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-fg-muted">A member or admin must approve these actions.</p>
      )}
    </div>
  );
}
