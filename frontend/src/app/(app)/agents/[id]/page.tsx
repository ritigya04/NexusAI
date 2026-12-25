"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { ActionCard, ApprovalPanel } from "@/components/agents/approval-panel";
import { RunTimeline } from "@/components/agents/run-timeline";
import { useSession } from "@/components/session";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { KeyValue, PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { AgentRunDetail } from "@/lib/types";
import { formatDateTime, formatMs } from "@/lib/utils";

export default function AgentRunPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const { notify } = useToast();
  const run = useApi<AgentRunDetail>(`/agents/runs/${id}`, undefined, {
    pollMs: 1500,
    shouldPoll: (r) => Boolean(r && ["queued", "running"].includes(r.status)),
  });
  const r = run.data;

  async function cancel() {
    try {
      await api.post(`/agents/runs/${id}/cancel`);
      notify("Run cancelled");
      void run.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  if (run.error) return <PageContainer><BackLink href="/agents" label="Agent Center" /><ErrorState error={run.error} onRetry={run.reload} /></PageContainer>;
  if (!r) return <PageContainer><Skeleton className="mb-4 h-8 w-80" /><Skeleton className="h-72" /></PageContainer>;

  return (
    <PageContainer>
      <PageHeader
        back={<BackLink href="/agents" label="Agent Center" />}
        title="Investigation run"
        description={r.incident_id ? <>For incident <Link href={`/incidents/${r.incident_id}`} className="text-accent hover:underline">{r.incident_title}</Link></> : undefined}
        actions={can("member") && ["queued", "awaiting_approval"].includes(r.status) && <Button variant="danger" onClick={() => void cancel()}>Cancel run</Button>}
      />
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-6">
          <Panel title="Run" bodyClassName="p-4">
            <KeyValue
              items={[
                { label: "Status", value: <StatusBadge status={r.status} /> },
                { label: "Workflow", value: <span className="font-mono text-xs">{r.workflow}</span> },
                { label: "Started", value: formatDateTime(r.started_at) },
                { label: "Finished", value: formatDateTime(r.finished_at) },
                { label: "Report mode", value: r.result?.mode ?? "—" },
              ]}
            />
            {r.error && <p className="mt-3 text-xs text-danger">{r.error}</p>}
          </Panel>
          <Panel title="Graph execution" bodyClassName="p-4"><RunTimeline run={r} /></Panel>
        </div>
        <div className="space-y-6">
          {r.status === "awaiting_approval" && <ApprovalPanel run={r} canDecide={can("member")} onDecided={() => setTimeout(() => void run.reload(), 600)} />}
          {r.status !== "awaiting_approval" && r.proposed_actions.length > 0 && (
            <Panel title="External actions" bodyClassName="space-y-2 p-4">{r.proposed_actions.map((a) => <ActionCard key={a.id} action={a} />)}</Panel>
          )}
          {r.result?.summary && <Panel title="Summary" bodyClassName="p-4 text-[13px]">{r.result.summary}</Panel>}
          <Panel title={`Tool calls (${r.tool_executions.length})`}>
            {r.tool_executions.length === 0 ? (
              <p className="px-4 py-6 text-[13px] text-fg-muted">No tools called yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {r.tool_executions.map((t) => (
                  <li key={t.id} className="space-y-1 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[13px]">
                      <span className="font-mono text-xs">{t.tool_name}</span>
                      <Badge tone={t.status === "success" ? "success" : "danger"}>{t.status}</Badge>
                      <span className="ml-auto text-xs text-fg-subtle tabular-nums">{formatMs(t.latency_ms)}</span>
                    </div>
                    <p className="font-mono text-xs break-all text-fg-subtle">{JSON.stringify(t.input)}</p>
                    <p className="text-xs text-fg-muted">{t.status === "success" ? t.output_summary : t.error}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </PageContainer>
  );
}
