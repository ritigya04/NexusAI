"use client";

import { notFound } from "next/navigation";
import { useMemo, useState } from "react";

import { DailyLine, StatBand } from "@/components/charts";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { KeyValue, PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { ApiError } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { formatMs, formatNumber } from "@/lib/utils";

type Ranked = { label: string; key: string; count: number };

interface Insights {
  range: { days: number; from: string; to: string; timezone: string };
  visitors: { unique: number; new: number; returning: number; visits: number; page_views: number; active_users: number; visits_per_visitor: number };
  daily: { day: string; visitors: number; visits: number; page_views: number; signups: number; questions: number }[];
  devices: Ranked[];
  os: Ranked[];
  browsers: Ranked[];
  countries: Ranked[];
  referrers: Ranked[];
  pages: Ranked[];
  product: Record<"signups" | "workspaces" | "documents" | "questions" | "investigations" | "incidents" | "evaluations" | "logins_password" | "logins_code" | "password_resets", number>;
  funnel: { label: string; count: number }[];
  top_workspaces: Ranked[];
  health: { llm_calls: number; llm_failed: number; llm_rate_limited: number; answer_p50_ms: number | null; answer_p95_ms: number | null; client_errors: number; client_error_kinds: Ranked[] };
  totals: { users: number; workspaces: number; documents: number };
}

type Range = "7" | "30" | "90";
type Series = "visitors" | "signups" | "questions";

const SERIES: Record<Series, { label: string; color: string }> = {
  visitors: { label: "Visitors", color: "var(--accent)" },
  signups: { label: "Sign-ups", color: "var(--code)" },
  questions: { label: "Questions", color: "var(--docs)" },
};

const regionNames = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(["en"], { type: "region" }) : null;

function countryName(code: string): string {
  if (code === "unknown") return "Unknown";
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Horizontal bars for a ranked list; the widest bar is the top entry. */
function RankedList({ rows, empty = "No data yet", format = (r: Ranked) => r.label }: { rows: Ranked[]; empty?: string; format?: (r: Ranked) => string }) {
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return <p className="px-5 py-6 text-sm text-fg-subtle">{empty}</p>;
  return (
    <ul className="space-y-3 px-5 py-4">
      {rows.map((r) => (
        <li key={r.key} className="text-[13px]">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-fg">{format(r)}</span>
            <span className="shrink-0 text-fg-muted tabular-nums">
              {formatNumber(r.count)}
              <span className="ml-1.5 text-fg-subtle">{total ? Math.round((r.count / total) * 100) : 0}%</span>
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-2">
            <div className="h-1.5 rounded-full bg-accent" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Funnel({ steps }: { steps: Insights["funnel"] }) {
  // Accounts created without a tracked visit (Do Not Track, API sign-ups) can outnumber visitors, so bars
  // are scaled to the largest step rather than the first.
  const max = Math.max(1, ...steps.map((s) => s.count));
  return (
    <ol className="space-y-3 px-5 py-4">
      {steps.map((s, i) => {
        const prev = i === 0 ? null : (steps[i - 1]?.count ?? null);
        const rate = prev && s.count <= prev ? Math.round((s.count / prev) * 100) : null;
        return (
          <li key={s.label} className="text-[13px]">
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="text-fg">{s.label}</span>
              <span className="text-fg-muted tabular-nums">
                {formatNumber(s.count)}
                {rate !== null && <span className="ml-1.5 text-fg-subtle">{rate}% of previous step</span>}
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-2">
              <div className="h-2 rounded-full bg-[linear-gradient(90deg,var(--accent),var(--ai))]" style={{ width: `${Math.min(100, Math.max(2, (s.count / max) * 100))}%` }} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default function InsightsPage() {
  const [range, setRange] = useState<Range>("30");
  const [series, setSeries] = useState<Series>("visitors");
  const { data, error, loading, reload } = useApi<Insights>("/owner/insights", { days: range });
  const chartData = useMemo(() => (data?.daily ?? []).map((d) => ({ date: d.day, value: d[series] })), [data, series]);

  if (error instanceof ApiError && error.status === 404) notFound();

  const v = data?.visitors;
  const p = data?.product;
  const h = data?.health;

  return (
    <PageContainer wide>
      <PageHeader
        title="Insights"
        description="Visitors and usage across every workspace. Only owners listed in OWNER_EMAILS can open this page, and their own visits are not counted."
        actions={<Segmented label="Date range" value={range} onChange={setRange} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />}
      />

      {error && !(error instanceof ApiError && error.status === 404) ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data || loading ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <StatBand
            items={[
              { label: "Unique visitors", value: formatNumber(v!.unique), hint: `${formatNumber(v!.new)} new, ${formatNumber(v!.returning)} returning` },
              { label: "Visits", value: formatNumber(v!.visits), hint: `${formatNumber(v!.page_views)} page views, ${v!.visits_per_visitor} per visitor` },
              { label: "Sign-ups", value: formatNumber(p!.signups), hint: `${formatNumber(data.totals.users)} accounts in total` },
              { label: "Active users", value: formatNumber(v!.active_users), hint: "Signed in and opened a page" },
              { label: "Questions asked", value: formatNumber(p!.questions), hint: `${formatNumber(p!.documents)} documents uploaded` },
            ]}
          />

          <Panel
            title={`${SERIES[series].label} per day`}
            glow
            actions={<Segmented label="Chart" value={series} onChange={setSeries} options={(Object.keys(SERIES) as Series[]).map((k) => ({ value: k, label: SERIES[k].label }))} />}
          >
            <div className="px-3 py-4 sm:px-5">
              <DailyLine data={chartData} dataKey="value" color={SERIES[series].color} height={240} integer />
            </div>
          </Panel>

          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            <Panel title="Operating systems"><RankedList rows={data.os} /></Panel>
            <Panel title="Devices"><RankedList rows={data.devices} /></Panel>
            <Panel title="Browsers"><RankedList rows={data.browsers} /></Panel>
            <Panel title="Where visits came from"><RankedList rows={data.referrers} /></Panel>
            <Panel title="Countries"><RankedList rows={data.countries} format={(r) => countryName(r.key)} empty="Countries appear once the site runs behind the Cloudflare Worker" /></Panel>
            <Panel title="Most viewed pages"><RankedList rows={data.pages} /></Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Sign-up funnel"><Funnel steps={data.funnel} /></Panel>
            <Panel title="Product use">
              <div className="px-5 py-4">
                <KeyValue
                  items={[
                    { label: "Workspaces created", value: formatNumber(p!.workspaces) },
                    { label: "Documents uploaded", value: formatNumber(p!.documents) },
                    { label: "Incidents recorded", value: formatNumber(p!.incidents) },
                    { label: "Investigations run", value: formatNumber(p!.investigations) },
                    { label: "Evaluations run", value: formatNumber(p!.evaluations) },
                    { label: "Sign-ins with password", value: formatNumber(p!.logins_password) },
                    { label: "Sign-ins with email code", value: formatNumber(p!.logins_code) },
                    { label: "Password resets", value: formatNumber(p!.password_resets) },
                  ]}
                />
              </div>
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Most active workspaces"><RankedList rows={data.top_workspaces} empty="No questions asked in this period" /></Panel>
            <Panel title="Health">
              <div className="space-y-4 px-5 py-4">
                <KeyValue
                  items={[
                    { label: "AI requests", value: formatNumber(h!.llm_calls) },
                    { label: "Failed AI requests", value: `${formatNumber(h!.llm_failed)}${h!.llm_rate_limited ? ` (${formatNumber(h!.llm_rate_limited)} rate limited)` : ""}` },
                    { label: "Answer time, median", value: h!.answer_p50_ms === null ? "No answers yet" : formatMs(h!.answer_p50_ms) },
                    { label: "Answer time, slowest 5%", value: h!.answer_p95_ms === null ? "No answers yet" : formatMs(h!.answer_p95_ms) },
                    { label: "Errors in visitors' browsers", value: formatNumber(h!.client_errors) },
                  ]}
                />
              </div>
            </Panel>
          </div>

          <p className="max-w-3xl text-xs leading-relaxed text-fg-subtle">
            Days run from midnight to midnight in {data.range.timezone}. &quot;Returning&quot; means the visitor came on at least two different days. A visitor is counted from a one-way code made from the IP address and browser, so people on the same Wi-Fi can count as one
            visitor and one person on two devices counts as two. Phones in &quot;desktop site&quot; mode may be counted as computers. Visitors with Do Not Track or Global Privacy Control turned on are not counted.
            Page-view data is kept for 180 days; account and usage numbers come from the app&apos;s own records.
          </p>
        </div>
      )}
    </PageContainer>
  );
}
