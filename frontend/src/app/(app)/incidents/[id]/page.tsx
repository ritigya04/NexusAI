"use client";

import { FileSearch, Play, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { ApprovalPanel } from "@/components/agents/approval-panel";
import { RunTimeline } from "@/components/agents/run-timeline";
import { ReportView } from "@/components/incidents/report-view";
import { useSession } from "@/components/session";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Select, Textarea } from "@/components/ui/form";
import { KeyValue, PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { AgentRun, AgentRunDetail, IncidentDetail, IncidentStatus, Page, SimilarIncident } from "@/lib/types";
import { formatDateTime, timeAgo } from "@/lib/utils";

const ACTIVE = ["queued", "running", "awaiting_approval"];

function LogAnalysisView({ incident }: { incident: IncidentDetail }) {
  const a = incident.log_analysis;
  if (!incident.logs) return <EmptyState icon={FileSearch} title="No logs attached">Edit the incident and paste deployment or runtime logs to extract errors automatically.</EmptyState>;
  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
      <div className="space-y-4">
        <KeyValue
          items={[
            { label: "Lines", value: a.total_lines ?? 0 },
            { label: "Errors", value: <span className="text-danger">{a.error_lines ?? 0}</span> },
            { label: "Warnings", value: <span className="text-warning">{a.warning_lines ?? 0}</span> },
            { label: "Category", value: a.category ?? "unknown" },
            { label: "First timestamp", value: a.first_timestamp ?? "—" },
            { label: "Last timestamp", value: a.last_timestamp ?? "—" },
          ]}
        />
        {!!a.exception_types?.length && (
          <div className="space-y-1.5">
            <p className="text-xs text-fg-subtle">Exception types</p>
            <div className="flex flex-wrap gap-1">{a.exception_types.map((e) => <Badge key={e} tone="danger">{e}</Badge>)}</div>
          </div>
        )}
        {a.http_statuses && Object.keys(a.http_statuses).length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-fg-subtle">HTTP status codes</p>
            <div className="flex flex-wrap gap-1">{Object.entries(a.http_statuses).map(([k, v]) => <Badge key={k}>{k} × {v}</Badge>)}</div>
          </div>
        )}
      </div>
      <div className="space-y-4">
        {!!a.top_errors?.length && (
          <div className="space-y-1.5">
            <p className="text-xs text-fg-subtle">Most frequent errors (numbers, ids and timestamps normalized)</p>
            <ul className="divide-y divide-line rounded-md border border-line">
              {a.top_errors.map((e) => (
                <li key={e.signature} className="flex gap-3 px-3 py-2">
                  <span className="w-8 shrink-0 text-right font-mono text-xs text-logs">×{e.count}</span>
                  <code className="min-w-0 flex-1 font-mono text-xs break-all text-fg-muted">{e.example}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!a.stack_frames?.length && (
          <div className="space-y-1.5">
            <p className="text-xs text-fg-subtle">Stack frames (innermost first)</p>
            <pre className="overflow-x-auto rounded-md border border-line bg-surface-2 p-3 font-mono text-xs text-fg-muted">{a.stack_frames.join("\n")}</pre>
          </div>
        )}
        <details className="rounded-md border border-line">
          <summary className="cursor-pointer px-3 py-2 text-[13px] text-fg-muted">Raw logs</summary>
          <pre className="max-h-96 overflow-auto border-t border-line bg-surface-2 p-3 font-mono text-xs whitespace-pre text-fg-muted">{incident.logs}</pre>
        </details>
      </div>
    </div>
  );
}

function ResolutionEditor({ incident, canEdit, saving, onSave }: {
  incident: IncidentDetail;
  canEdit: boolean;
  saving: boolean;
  onSave: (changes: Partial<{ status: IncidentStatus; resolution: string }>) => void;
}) {
  const [resolution, setResolution] = useState(incident.resolution ?? "");
  return (
    <div className="max-w-2xl space-y-3">
      <p className="text-[13px] text-fg-muted">Describe the fix. Resolved incidents with a resolution are what future investigations learn from.</p>
      <Textarea rows={6} value={resolution} onChange={(e) => setResolution(e.target.value)} disabled={!canEdit} aria-label="Resolution" />
      {canEdit && (
        <div className="flex gap-2">
          <Button onClick={() => onSave({ resolution })} loading={saving}>Save resolution</Button>
          {incident.status !== "resolved" && <Button variant="primary" onClick={() => onSave({ resolution, status: "resolved" })} loading={saving}>Save and mark resolved</Button>}
        </div>
      )}
      {incident.resolved_at && <p className="text-xs text-fg-subtle">Resolved {formatDateTime(incident.resolved_at)}</p>}
    </div>
  );
}

export default function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useSession();
  const { notify } = useToast();
  const [tab, setTab] = useState("report");
  const [starting, setStarting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const incident = useApi<IncidentDetail>(`/incidents/${id}`);
  const runs = useApi<Page<AgentRun>>("/agents/runs", { incident_id: id, limit: 1 });
  const latest = runs.data?.items[0];
  const run = useApi<AgentRunDetail>(latest ? `/agents/runs/${latest.id}` : null, undefined, {
    pollMs: 1500,
    shouldPoll: (r) => Boolean(r && (r.status === "queued" || r.status === "running")),
  });
  const similar = useApi<SimilarIncident[]>(`/incidents/${id}/similar`);
  const inc = incident.data;

  // When a run finishes, reload the incident so the new report appears.
  const runStatus = run.data?.status;
  useEffect(() => {
    if (runStatus === "completed" || runStatus === "failed") void incident.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runStatus]);

  async function investigate() {
    setStarting(true);
    try {
      await api.post<AgentRun>(`/incidents/${id}/investigate`);
      await runs.reload();
      setTab("report");
      notify("Investigation started");
    } catch (e) {
      notify(e instanceof ApiError && e.code === "conflict" ? "An investigation is already running" : errorMessage(e), "error");
    } finally {
      setStarting(false);
    }
  }

  async function update(changes: Partial<{ status: IncidentStatus; resolution: string }>) {
    setSaving(true);
    try {
      incident.setData(await api.patch<IncidentDetail>(`/incidents/${id}`, changes));
      notify("Incident updated");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    try {
      await api.delete(`/incidents/${id}`);
      notify("Incident deleted");
      router.push("/incidents");
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  if (incident.error) return <PageContainer><BackLink href="/incidents" label="Incidents" /><ErrorState error={incident.error} onRetry={incident.reload} /></PageContainer>;
  if (!inc) return <PageContainer><Skeleton className="mb-4 h-8 w-96" /><Skeleton className="h-64 w-full" /></PageContainer>;

  const currentRun = run.data;
  const running = currentRun && ACTIVE.includes(currentRun.status);
  const hasReport = Object.keys(inc.report ?? {}).length > 0;

  return (
    <PageContainer wide>
      <PageHeader
        back={<BackLink href="/incidents" label="Incidents" />}
        title={inc.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={inc.severity} />
            <StatusBadge status={inc.status} />
            {inc.service && <span>{inc.service}</span>}
            {inc.environment && <span className="text-fg-subtle">{inc.environment}</span>}
            <span className="text-fg-subtle">opened {timeAgo(inc.created_at)}</span>
          </span>
        }
        actions={
          can("member") && (
            <>
              <Select value={inc.status} onChange={(e) => void update({ status: e.target.value as IncidentStatus })} aria-label="Incident status" className="w-36" disabled={saving}>
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="mitigated">Mitigated</option>
                <option value="resolved">Resolved</option>
              </Select>
              <Button variant="primary" onClick={() => void investigate()} loading={starting} disabled={Boolean(running)}>
                <Play className="h-3.5 w-3.5" /> {hasReport ? "Investigate again" : "Investigate"}
              </Button>
              <Button variant="ghost" size="icon" aria-label="Delete incident" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" /></Button>
            </>
          )
        }
      />
      {inc.description && <p className="mb-6 max-w-3xl text-[13px] whitespace-pre-wrap text-fg-muted">{inc.description}</p>}

      {currentRun && (running || currentRun.status === "failed") && (
        <div className="mb-6 grid gap-4 lg:grid-cols-[320px_1fr]">
          <Panel title="Investigation progress" bodyClassName="p-4" actions={<Link href={`/agents/${currentRun.id}`} className="text-xs text-accent hover:underline">Run details</Link>}>
            <RunTimeline run={currentRun} />
            {currentRun.error && <p className="mt-3 text-xs text-danger">{currentRun.error}</p>}
          </Panel>
          {currentRun.status === "awaiting_approval" && (
            <ApprovalPanel run={currentRun} canDecide={can("member")} onDecided={() => setTimeout(() => void run.reload().then(() => runs.reload()), 600)} />
          )}
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "report", label: "Investigation report" }, { value: "logs", label: "Log analysis" }, { value: "similar", label: `Similar incidents${similar.data ? ` (${similar.data.length})` : ""}` }, { value: "resolution", label: "Resolution" }]}>
        <TabPanel value="report">
          {hasReport ? (
            <ReportView report={inc.report} />
          ) : (
            <EmptyState icon={FileSearch} title={running ? "Investigation in progress" : "No investigation yet"}>
              {running
                ? "The report appears here when the agent finishes."
                : "The agent reads the logs, searches your documentation and past incidents, and separates verified facts from hypotheses."}
            </EmptyState>
          )}
        </TabPanel>
        <TabPanel value="logs"><LogAnalysisView incident={inc} /></TabPanel>
        <TabPanel value="similar">
          {similar.data?.length ? (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {similar.data.map((s) => (
                <li key={s.id}>
                  <Link href={`/incidents/${s.id}`} className="block space-y-1 px-4 py-3 hover:bg-surface-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={s.severity} />
                      <span className="text-[13px] font-medium">{s.title}</span>
                      <StatusBadge status={s.status} />
                      <span className="ml-auto font-mono text-xs text-fg-subtle">similarity {s.score.toFixed(2)}</span>
                    </div>
                    {s.resolution && <p className="text-xs text-fg-muted">Resolution: {s.resolution}</p>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-fg-muted">No similar incidents recorded yet.</p>
          )}
        </TabPanel>
        <TabPanel value="resolution">
          <ResolutionEditor key={inc.resolution ?? ""} incident={inc} canEdit={can("member")} saving={saving} onSave={(changes) => void update(changes)} />
        </TabPanel>
      </Tabs>
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title="Delete incident" description="The incident, its report and its agent runs will be deleted." confirmLabel="Delete incident" onConfirm={() => void remove()} />
    </PageContainer>
  );
}
