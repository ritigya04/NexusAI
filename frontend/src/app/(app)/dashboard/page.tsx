"use client";

import { CheckCircle2, Circle } from "lucide-react";
import Link from "next/link";

import { DailyBars, StatBand } from "@/components/charts";
import { useSession } from "@/components/session";
import { SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { useApi } from "@/lib/hooks";
import type { DocumentItem, GithubStatus, Incident, Metrics, Page } from "@/lib/types";
import { formatMs, formatNumber, formatUsd, pct, timeAgo } from "@/lib/utils";

function GettingStarted({ metrics, github }: { metrics: Metrics; github?: GithubStatus }) {
  const steps = [
    { done: metrics.totals.documents > 0, label: "Upload documentation", href: "/knowledge", detail: "PDF, DOCX, Markdown or text" },
    { done: metrics.totals.questions > 0, label: "Ask the assistant a question", href: "/assistant", detail: "Answers cite the passages they use" },
    { done: Object.keys(metrics.incidents_by_status).length > 0, label: "Record an incident", href: "/incidents", detail: "Paste logs and run an investigation" },
    { done: Boolean(github?.connected), label: "Connect GitHub", href: "/github", detail: "Read code, commits and issues" },
  ];
  if (steps.every((s) => s.done)) return null;
  return (
    <Panel title="Set up your workspace" className="mb-6">
      <ol className="divide-y divide-line">
        {steps.map((s) => (
          <li key={s.label}>
            <Link href={s.href} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
              {s.done ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="Done" /> : <Circle className="h-4 w-4 text-fg-subtle" aria-label="Not done" />}
              <span className={s.done ? "text-fg-muted line-through" : "text-fg"}>{s.label}</span>
              <span className="ml-auto hidden text-xs text-fg-subtle sm:block">{s.detail}</span>
            </Link>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

export default function DashboardPage() {
  const { session } = useSession();
  const metrics = useApi<Metrics>("/evaluations/metrics", { days: 14 });
  const incidents = useApi<Page<Incident>>("/incidents", { limit: 6, status: "open" });
  const docs = useApi<Page<DocumentItem>>("/documents", { limit: 6 });
  const github = useApi<GithubStatus>("/github/status");
  const m = metrics.data;

  return (
    <PageContainer>
      <PageHeader title="Dashboard" description={`Activity in ${session.organization?.name ?? "your organization"} over the last 14 days.`} />
      {metrics.error && <ErrorState error={metrics.error} onRetry={metrics.reload} />}
      {!m && !metrics.error && <Skeleton className="mb-6 h-24 w-full" />}
      {m && (
        <>
          <GettingStarted metrics={m} github={github.data} />
          <StatBand
            items={[
              { label: "Questions answered", value: formatNumber(m.totals.questions) },
              { label: "Grounded answers", value: pct(m.totals.grounded_rate), hint: "cite at least one source" },
              { label: "Answer latency", value: formatMs(m.totals.avg_answer_latency_ms), hint: `p95 ${formatMs(m.totals.p95_answer_latency_ms)}` },
              { label: "Estimated LLM cost", value: formatUsd(m.totals.estimated_cost_usd), hint: `${formatNumber(m.totals.prompt_tokens + m.totals.completion_tokens)} tokens` },
              { label: "Indexed documents", value: formatNumber(m.totals.documents), hint: `${formatNumber(m.totals.chunks)} chunks` },
            ]}
          />
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Panel title="Questions per day" bodyClassName="p-4">
              <DailyBars data={m.daily} dataKey="questions" />
            </Panel>
            <Panel title="LLM tokens per day" bodyClassName="p-4">
              <DailyBars data={m.daily} dataKey="tokens" color="var(--code)" />
            </Panel>
          </div>
        </>
      )}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Open incidents" actions={<Link href="/incidents" className="text-xs text-accent hover:underline">View all</Link>}>
          {incidents.loading ? (
            <div className="space-y-2 p-4"><Skeleton className="h-5" /><Skeleton className="h-5" /></div>
          ) : incidents.data?.items.length ? (
            <ul className="divide-y divide-line">
              {incidents.data.items.map((i) => (
                <li key={i.id}>
                  <Link href={`/incidents/${i.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <SeverityBadge severity={i.severity} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{i.title}</span>
                    <span className="text-xs text-fg-subtle">{timeAgo(i.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-[13px] text-fg-muted">No open incidents.</p>
          )}
        </Panel>
        <Panel title="Recent documents" actions={<Link href="/knowledge" className="text-xs text-accent hover:underline">View all</Link>}>
          {docs.loading ? (
            <div className="space-y-2 p-4"><Skeleton className="h-5" /><Skeleton className="h-5" /></div>
          ) : docs.data?.items.length ? (
            <ul className="divide-y divide-line">
              {docs.data.items.map((d) => (
                <li key={d.id}>
                  <Link href={`/knowledge/${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <span className="min-w-0 flex-1 truncate text-[13px]">{d.title}</span>
                    <StatusBadge status={d.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-[13px] text-fg-muted">No documents yet.</p>
          )}
        </Panel>
      </div>
    </PageContainer>
  );
}
