"use client";

import { Workflow } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { StatusBadge, Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useApi } from "@/lib/hooks";
import type { AgentRun, Page, ToolExecution } from "@/lib/types";
import { formatMs, timeAgo } from "@/lib/utils";

function duration(run: AgentRun) {
  if (!run.started_at) return "—";
  const end = run.finished_at ? new Date(run.finished_at).getTime() : Date.now();
  return formatMs(end - new Date(run.started_at).getTime());
}

export default function AgentCenterPage() {
  const [tab, setTab] = useState("runs");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const runs = useApi<Page<AgentRun>>("/agents/runs", { status, limit: 50 }, {
    pollMs: 3000,
    shouldPoll: (d) => Boolean(d?.items.some((r) => r.status === "running" || r.status === "queued")),
  });
  const tools = useApi<Page<ToolExecution>>(tab === "tools" ? "/agents/tool-executions" : null, { source, limit: 100 });

  return (
    <PageContainer>
      <PageHeader
        title="Agent Center"
        description="Every investigation the agent ran, each step it took, and every tool it called, including calls made by MCP clients with your API tokens."
      />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "runs", label: "Investigation runs" }, { value: "tools", label: "Tool executions" }]}>
        <TabPanel value="runs" className="space-y-4">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Run status" className="w-48">
            <option value="">All statuses</option>
            <option value="running">Running</option>
            <option value="awaiting_approval">Awaiting approval</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </Select>
          {runs.error && <ErrorState error={runs.error} onRetry={runs.reload} />}
          <div className="overflow-hidden glass rounded-xl">
            {runs.loading && !runs.data ? (
              <SkeletonRows />
            ) : !runs.data?.items.length ? (
              <EmptyState icon={Workflow} title="No investigations yet" action={<Link href="/incidents"><Button>Open incidents</Button></Link>}>
                Start one from an incident page. Runs that propose external actions wait here for approval.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {runs.data.items.map((r) => (
                  <li key={r.id}>
                    <Link href={`/agents/${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-surface-2 sm:flex-nowrap">
                      <StatusBadge status={r.status} />
                      <span className="min-w-0 flex-1 truncate text-[13px]">
                        {r.result?.summary || r.error || `Step: ${r.current_step ?? "starting"}`}
                      </span>
                      {r.proposed_actions.length > 0 && <Badge tone="warning">{r.proposed_actions.length} action(s)</Badge>}
                      <span className="text-xs text-fg-subtle tabular-nums">{r.steps.length} steps, {duration(r)}</span>
                      <span className="w-24 text-right text-xs text-fg-subtle">{timeAgo(r.created_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabPanel>
        <TabPanel value="tools" className="space-y-4">
          <Select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Caller" className="w-48">
            <option value="">All callers</option>
            <option value="agent">Investigation agent</option>
            <option value="mcp">MCP clients</option>
          </Select>
          {tools.error && <ErrorState error={tools.error} onRetry={tools.reload} />}
          <div className="overflow-x-auto glass rounded-xl">
            {tools.loading && !tools.data ? (
              <SkeletonRows />
            ) : !tools.data?.items.length ? (
              <EmptyState icon={Workflow} title="No tool executions recorded">Tool calls from the agent and from MCP clients are logged here with inputs, results and latency.</EmptyState>
            ) : (
              <table className="rtable w-full text-[13px] sm:min-w-[640px]">
                <thead className="border-b border-line text-left text-xs text-fg-subtle">
                  <tr>
                    <th className="px-4 py-2 font-normal">Tool</th>
                    <th className="px-4 py-2 font-normal">Caller</th>
                    <th className="px-4 py-2 font-normal">Input</th>
                    <th className="px-4 py-2 font-normal">Result</th>
                    <th className="px-4 py-2 text-right font-normal">Latency</th>
                    <th className="px-4 py-2 text-right font-normal">When</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {tools.data.items.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2 font-mono text-xs">{t.tool_name}</td>
                      <td data-label="Caller" className="px-4 py-2"><Badge tone={t.source === "mcp" ? "accent" : "neutral"}>{t.source}</Badge></td>
                      <td data-label="Input" className="max-w-56 truncate px-4 py-2 font-mono text-xs text-fg-muted" title={JSON.stringify(t.input)}>{JSON.stringify(t.input)}</td>
                      <td data-label="Result" className="px-4 py-2 text-xs">{t.status === "success" ? t.output_summary : <span className="text-danger">{t.error}</span>}</td>
                      <td data-label="Latency" className="px-4 py-2 text-right text-xs tabular-nums">{formatMs(t.latency_ms)}</td>
                      <td data-label="When" className="px-4 py-2 text-right text-xs text-fg-subtle">{timeAgo(t.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </TabPanel>
      </Tabs>
    </PageContainer>
  );
}
