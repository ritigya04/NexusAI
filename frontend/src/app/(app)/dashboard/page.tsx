"use client";

import { CheckCircle2, Circle, Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DailyBars, DailyLine, Gauge, Sparkline, StatBand } from "@/components/charts";
import { useSession } from "@/components/session";
import { SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { useApi } from "@/lib/hooks";
import type { DocumentItem, GithubStatus, Incident, Metrics, Page } from "@/lib/types";
import { formatMs, formatNumber, formatUsd, pct, timeAgo } from "@/lib/utils";

type Range = "7" | "14" | "30";

function GettingStarted({ metrics, github }: { metrics: Metrics; github?: GithubStatus }) {
  const steps = [
    { done: metrics.totals.documents > 0, label: "Upload documentation", href: "/knowledge", detail: "PDF, DOCX, Markdown or text", cta: "Upload" },
    { done: metrics.totals.questions > 0, label: "Ask the assistant a question", href: "/assistant", detail: "Answers cite the passages they use", cta: "Ask" },
    { done: Object.keys(metrics.incidents_by_status).length > 0, label: "Record an incident", href: "/incidents", detail: "Paste logs and run an investigation", cta: "Record" },
    { done: Boolean(github?.connected), label: "Connect GitHub", href: "/github", detail: "Read code, commits and issues", cta: "Connect" },
  ];
  if (steps.every((s) => s.done)) return null;
  return (
    <Panel title="Set up your workspace" className="mb-6" glow>
      <ol className="divide-y divide-line">
        {steps.map((s) => (
          <li key={s.label}>
            <Link href={s.href} className="group flex min-h-14 items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-2/60">
              {s.done ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 fill-accent/15 text-accent drop-shadow-[0_0_6px_var(--accent)]" aria-label="Done" />
              ) : (
                <Circle className="h-5 w-5 shrink-0 text-fg-subtle" aria-label="Not done" />
              )}
              <span className={s.done ? "text-fg-muted" : "font-medium text-fg"}>{s.label}</span>
              <span className="ml-auto hidden text-[13px] text-fg-subtle md:block">{s.detail}</span>
              {!s.done && (
                <span className="ml-auto rounded-md border border-line bg-surface-2/60 px-2.5 py-1 text-xs font-medium text-fg transition-colors group-hover:border-accent/50 group-hover:text-accent md:ml-3">
                  {s.cta}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** Download the daily series shown on the page as CSV, built in the browser from data already loaded. */
function exportCsv(m: Metrics, orgName: string) {
  const header = "date,questions,llm_tokens,estimated_cost_usd,avg_answer_latency_ms";
  const rows = m.daily.map((d) => [d.date, d.questions, d.tokens, d.cost_usd, d.avg_latency_ms].join(","));
  const blob = new Blob([[header, ...rows].join("\n") + "\n"], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${orgName.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}-activity-${m.window_days}d.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function DashboardPage() {
  const { session } = useSession();
  const [range, setRange] = useState<Range>("14");
  const metrics = useApi<Metrics>("/evaluations/metrics", { days: Number(range) });
  const incidents = useApi<Page<Incident>>("/incidents", { limit: 6, status: "open" });
  const docs = useApi<Page<DocumentItem>>("/documents", { limit: 6 });
  const github = useApi<GithubStatus>("/github/status");
  const m = metrics.data;
  const orgName = session.organization?.name ?? "your organization";
  const totalQuestions = m?.daily.reduce((n, d) => n + d.questions, 0) ?? 0;
  const totalTokens = m?.daily.reduce((n, d) => n + d.tokens, 0) ?? 0;

  return (
    <PageContainer wide>
      <PageHeader
        title="Dashboard"
        description={`Activity in ${orgName} over the last ${range} days.`}
        actions={
          <>
            <Segmented label="Date range" value={range} onChange={setRange}
              options={[{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }]} />
            <Button onClick={() => m && exportCsv(m, orgName)} disabled={!m} title="Download the daily activity as CSV">
              <Download className="h-4 w-4" aria-hidden /> Export
            </Button>
          </>
        }
      />
      {metrics.error && <ErrorState error={metrics.error} onRetry={metrics.reload} />}
      {!m && !metrics.error && <Skeleton className="mb-6 h-24 w-full" />}
      {m && (
        <>
          <GettingStarted metrics={m} github={github.data} />
          <StatBand
            items={[
              { label: "Questions answered", value: formatNumber(m.totals.questions), hint: "total questions",
                visual: <Sparkline values={m.daily.map((d) => d.questions)} /> },
              { label: "Grounded answers", value: pct(m.totals.grounded_rate), hint: "cite at least one source",
                visual: m.totals.grounded_rate !== null ? <Gauge value={m.totals.grounded_rate} /> : undefined },
              { label: "Answer latency", value: formatMs(m.totals.avg_answer_latency_ms), hint: `p95 ${formatMs(m.totals.p95_answer_latency_ms)}`,
                visual: <Sparkline values={m.daily.map((d) => d.avg_latency_ms)} color="var(--ai)" /> },
              { label: "Estimated LLM cost", value: formatUsd(m.totals.estimated_cost_usd), hint: `${formatNumber(m.totals.prompt_tokens + m.totals.completion_tokens)} tokens`,
                visual: <Sparkline values={m.daily.map((d) => d.cost_usd)} color="var(--code)" /> },
              { label: "Indexed documents", value: formatNumber(m.totals.documents), hint: `${formatNumber(m.totals.chunks)} chunks` },
            ]}
          />
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Panel title="Questions per day" glow bodyClassName="p-4"
              actions={<span className="rounded-full border border-line px-2.5 py-0.5 text-xs text-fg-muted tabular-nums">
                Total {formatNumber(totalQuestions)}, avg {(totalQuestions / m.daily.length).toFixed(1)} per day</span>}>
              <DailyLine data={m.daily} dataKey="questions" integer />
            </Panel>
            <Panel title="LLM tokens per day" bodyClassName="p-4"
              actions={<span className="rounded-full border border-line px-2.5 py-0.5 text-xs text-fg-muted tabular-nums">{formatNumber(totalTokens)} tokens</span>}>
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
                  <Link href={`/incidents/${i.id}`} className="flex min-h-12 items-center gap-3 px-5 py-2.5 hover:bg-surface-2/60">
                    <SeverityBadge severity={i.severity} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{i.title}</span>
                    <span className="text-xs text-fg-subtle">{timeAgo(i.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-6 text-[13px] text-fg-muted">No open incidents.</p>
          )}
        </Panel>
        <Panel title="Recent documents" actions={<Link href="/knowledge" className="text-xs text-accent hover:underline">View all</Link>}>
          {docs.loading ? (
            <div className="space-y-2 p-4"><Skeleton className="h-5" /><Skeleton className="h-5" /></div>
          ) : docs.data?.items.length ? (
            <ul className="divide-y divide-line">
              {docs.data.items.map((d) => (
                <li key={d.id}>
                  <Link href={`/knowledge/${d.id}`} className="flex min-h-12 items-center gap-3 px-5 py-2.5 hover:bg-surface-2/60">
                    <span className="min-w-0 flex-1 truncate text-[13px]">{d.title}</span>
                    <StatusBadge status={d.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-6 text-[13px] text-fg-muted">No documents yet.</p>
          )}
        </Panel>
      </div>
    </PageContainer>
  );
}
