"use client";

import { FlaskConical } from "lucide-react";
import { useState } from "react";

import { DailyLine, MetricBars, StatBand } from "@/components/charts";
import { useSession } from "@/components/session";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { EvalRun, EvalRunDetail, Metrics, Page } from "@/lib/types";
import { formatMs, formatNumber, pct, timeAgo } from "@/lib/utils";

const CONFIG_LABELS: Record<string, string> = { dense: "Semantic", sparse: "BM25", hybrid: "Hybrid (RRF)", hybrid_rerank: "Hybrid + rerank" };
const CONFIG_COLORS: Record<string, string> = { dense: "var(--docs)", sparse: "var(--logs)", hybrid: "var(--code)", hybrid_rerank: "var(--accent)" };

// A starter dataset for the sample documents in evaluation/sample_docs. Replace it with questions about your own documents.
const SAMPLE_DATASET = `{"question": "What is the default max_retry_attempts for the payments client?", "expected_documents": ["payments-api.md"], "expected_phrases": ["max_retry_attempts"]}
{"question": "Is PAY_TIMEOUT_504 safe to retry?", "expected_documents": ["payments-api.md"], "expected_phrases": ["PAY_TIMEOUT_504"]}
{"question": "How do I mitigate a database connection pool exhausted alert?", "expected_documents": ["database-runbook.md"], "expected_phrases": ["DB_POOL_SIZE"]}
{"question": "How do we roll back a bad deployment?", "expected_documents": ["deployment-guide.md"], "expected_phrases": ["rollback"]}`;

function parseDataset(text: string) {
  const trimmed = text.trim();
  const items = trimmed.startsWith("[") ? JSON.parse(trimmed) : trimmed.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  if (!Array.isArray(items) || !items.length) throw new Error("The dataset is empty");
  return items;
}

function NewRunDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void }) {
  const { notify } = useToast();
  const [name, setName] = useState("Retrieval comparison");
  const [dataset, setDataset] = useState(SAMPLE_DATASET);
  const [topK, setTopK] = useState("5");
  const [generation, setGeneration] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setError(null);
    let items;
    try {
      items = parseDataset(dataset);
    } catch (e) {
      setError(`Invalid dataset: ${(e as Error).message}`);
      return;
    }
    setBusy(true);
    try {
      await api.post("/evaluations/runs", { name, items, top_k: Number(topK), evaluate_generation: generation });
      notify("Evaluation started");
      onOpenChange(false);
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New evaluation run" className="max-w-2xl"
      description="Each question is answered by four retrieval configurations so you can see which one finds the expected documents."
      footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void create()}>Run evaluation</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
          <Field label="Name" htmlFor="ev-name"><Input id="ev-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Top k" htmlFor="ev-k">
            <Select id="ev-k" value={topK} onChange={(e) => setTopK(e.target.value)}>{[3, 5, 8, 10].map((k) => <option key={k}>{k}</option>)}</Select>
          </Field>
        </div>
        <Field label="Golden dataset (JSON lines)" htmlFor="ev-data" error={error ?? undefined}
          hint="One object per line: question, expected_documents (titles or filenames), optional expected_phrases. Prefilled with questions about the sample documents in evaluation/sample_docs.">
          <Textarea id="ev-data" rows={9} value={dataset} onChange={(e) => setDataset(e.target.value)} className="font-mono text-xs" spellCheck={false} />
        </Field>
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" checked={generation} onChange={(e) => setGeneration(e.target.checked)} className="mt-1 accent-[var(--accent)]" />
          <span>Also generate answers and score faithfulness, answer relevance and citation correctness with the LLM as judge. Uses LLM tokens.</span>
        </label>
      </div>
    </Dialog>
  );
}

function RunDetail({ id }: { id: string }) {
  const run = useApi<EvalRunDetail>(`/evaluations/runs/${id}`, undefined, { pollMs: 2000, shouldPoll: (r) => r?.status === "running" });
  const r = run.data;
  if (run.error) return <ErrorState error={run.error} />;
  if (!r) return <Skeleton className="h-40" />;
  if (r.status === "running") return <p className="text-[13px] text-fg-muted" role="status">Running {r.item_count} questions…</p>;
  if (r.status === "failed") return <ErrorState error={new Error(r.error ?? "Evaluation failed")} />;
  const configs = r.summary.configurations ?? {};
  const names = Object.keys(configs);
  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {(["recall_at_k", "mrr", "precision_at_k", "hit_rate"] as const).map((metric) => (
          <Panel key={metric} title={{ recall_at_k: `Recall@${r.summary.k}`, mrr: "MRR", precision_at_k: `Precision@${r.summary.k}`, hit_rate: "Hit rate" }[metric]} bodyClassName="p-4">
            <MetricBars rows={names.map((n) => ({ label: CONFIG_LABELS[n] ?? n, value: configs[n]?.[metric] ?? 0, color: CONFIG_COLORS[n] }))} />
          </Panel>
        ))}
      </div>
      {r.summary.generation && (() => {
        const g = r.summary.generation;
        // Older runs have no counts; treat them as fully scored.
        const scored = g.scored ?? r.item_count;
        const attempted = g.attempted ?? r.item_count;
        const coverage = `on ${scored} of ${attempted} questions`;
        return (
          <div className="space-y-2">
            {scored === 0 ? (
              <p role="alert" className="text-[13px] text-danger">No answers could be scored. Every generation call failed; see the errors below.</p>
            ) : (
              <StatBand items={[
                { label: "Faithfulness", value: pct(g.faithfulness), hint: `claims supported by context, ${coverage}` },
                { label: "Answer relevance", value: pct(g.answer_relevance), hint: coverage },
                { label: "Citation correctness", value: pct(g.citation_correctness), hint: `cited passages that are relevant, ${coverage}` },
              ]} />
            )}
            {scored > 0 && scored < attempted && (
              <p role="status" className="text-[13px] text-warning">
                {attempted - scored} of {attempted} answers could not be scored, so these averages cover only {scored} questions. The errors are listed per question below.
              </p>
            )}
          </div>
        );
      })()}
      <Panel title="Per question">
        <div className="overflow-x-auto">
          <table className="rtable w-full text-[13px] sm:min-w-[640px]">
            <thead className="border-b border-line text-left text-xs text-fg-subtle">
              <tr><th className="px-4 py-2 font-normal">Question</th>{names.map((n) => <th key={n} className="px-3 py-2 text-right font-normal">{CONFIG_LABELS[n]} recall</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {r.results.map((row, i) => (
                <tr key={i}>
                  <td className="max-w-80 px-4 py-2">
                    <p className="sm:truncate" title={row.question}>{row.question}</p>
                    {row.generation?.error && <p className="text-xs text-danger">{row.generation.error}</p>}
                  </td>
                  {names.map((n) => {
                    const v = row.configs[n]?.recall ?? 0;
                    return <td key={n} data-label={`${CONFIG_LABELS[n] ?? n} recall`} className={`px-3 py-2 text-right tabular-nums ${v >= 1 ? "text-success" : v > 0 ? "text-warning" : "text-danger"}`}>{v.toFixed(2)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export default function EvaluationPage() {
  const { can } = useSession();
  const [tab, setTab] = useState("monitoring");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [days, setDays] = useState("14");
  const metrics = useApi<Metrics>("/evaluations/metrics", { days });
  const runs = useApi<Page<EvalRun>>("/evaluations/runs", { limit: 20 }, { pollMs: 3000, shouldPoll: (d) => Boolean(d?.items.some((r) => r.status === "running")) });
  const m = metrics.data;
  const activeRun = selected ?? runs.data?.items[0]?.id ?? null;

  return (
    <PageContainer>
      <PageHeader
        title="Evaluation & Monitoring"
        description="Production usage measured from real requests, and offline evaluations that compare retrieval strategies on a golden dataset."
        actions={tab === "evaluations" && can("member") && <Button variant="primary" onClick={() => setCreating(true)}>New evaluation</Button>}
      />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "monitoring", label: "Monitoring" }, { value: "evaluations", label: "Evaluations" }]}>
        <TabPanel value="monitoring" className="space-y-6">
          <div className="flex items-center gap-2">
            <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label="Time window" className="w-40">
              <option value="7">Last 7 days</option>
              <option value="14">Last 14 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </Select>
            <span className="text-xs text-fg-subtle">Costs are estimates from token counts and configured per-token prices.</span>
          </div>
          {metrics.error && <ErrorState error={metrics.error} onRetry={metrics.reload} />}
          {!m ? <Skeleton className="h-64" /> : (
            <>
              <StatBand items={[
                { label: "LLM calls", value: formatNumber(m.totals.llm_calls), hint: `${m.totals.llm_errors} errors` },
                { label: "Prompt tokens", value: formatNumber(m.totals.prompt_tokens) },
                { label: "Completion tokens", value: formatNumber(m.totals.completion_tokens) },
                { label: "Estimated cost", value: `$${m.totals.estimated_cost_usd.toFixed(4)}` },
                { label: "User feedback", value: `${m.totals.feedback_up} / ${m.totals.feedback_down}`, hint: "helpful / not helpful" },
              ]} />
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Average answer latency" bodyClassName="p-4"><DailyLine data={m.daily} dataKey="avg_latency_ms" unit=" ms" /></Panel>
                <Panel title="Estimated cost per day (USD)" bodyClassName="p-4"><DailyLine data={m.daily} dataKey="cost_usd" color="var(--logs)" /></Panel>
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="LLM usage by purpose">
                  {m.llm_by_purpose.length ? (
                    <table className="rtable w-full text-[13px]">
                      <thead className="border-b border-line text-xs text-fg-subtle">
                        <tr><th className="px-4 py-2 text-left font-normal">Purpose</th><th className="px-4 py-2 text-right font-normal">Calls</th><th className="px-4 py-2 text-right font-normal">Tokens</th><th className="px-4 py-2" /></tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {m.llm_by_purpose.map((p) => (
                          <tr key={p.purpose}><td className="px-4 py-2 font-mono text-xs">{p.purpose}</td><td data-label="Calls" className="px-4 py-2 text-right tabular-nums">{p.calls} calls</td><td data-label="Tokens" className="px-4 py-2 text-right text-fg-muted tabular-nums">{formatNumber(p.tokens)} tokens</td>{p.errors ? <td data-label="Errors" className="px-4 py-2 text-right"><Badge tone="danger">{p.errors} errors</Badge></td> : <td className="px-4 py-2" />}</tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <p className="px-4 py-6 text-[13px] text-fg-muted">No LLM calls in this window.</p>}
                </Panel>
                <Panel title="Tool executions">
                  {m.tools.length ? (
                    <table className="rtable w-full text-[13px]">
                      <thead className="border-b border-line text-xs text-fg-subtle">
                        <tr><th className="px-4 py-2 text-left font-normal">Tool</th><th className="px-4 py-2 text-right font-normal">Succeeded</th><th className="px-4 py-2 text-right font-normal">Failed</th><th className="px-4 py-2 text-right font-normal">Avg latency</th></tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {m.tools.map((t) => (
                          <tr key={t.tool}><td className="px-4 py-2 font-mono text-xs">{t.tool}</td><td data-label="Succeeded" className="px-4 py-2 text-right text-success tabular-nums">{t.success}</td><td data-label="Failed" className="px-4 py-2 text-right text-danger tabular-nums">{t.error}</td><td data-label="Avg latency" className="px-4 py-2 text-right text-fg-muted tabular-nums">{formatMs(t.avg_latency_ms)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <p className="px-4 py-6 text-[13px] text-fg-muted">No tool executions in this window.</p>}
                </Panel>
              </div>
              <Panel title="Agent runs" bodyClassName="flex flex-wrap gap-3 p-4">
                {Object.keys(m.agent_runs_by_status).length ? Object.entries(m.agent_runs_by_status).map(([k, v]) => (
                  <span key={k} className="flex items-center gap-2 text-[13px]"><StatusBadge status={k} /> {v}</span>
                )) : <span className="text-[13px] text-fg-muted">No investigations yet.</span>}
              </Panel>
            </>
          )}
        </TabPanel>
        <TabPanel value="evaluations">
          {runs.error && <ErrorState error={runs.error} onRetry={runs.reload} />}
          {runs.data && !runs.data.items.length ? (
            <EmptyState icon={FlaskConical} title="No evaluations yet" action={can("member") ? <Button onClick={() => setCreating(true)}>Run an evaluation</Button> : undefined}>
              An evaluation asks a set of questions with known relevant documents and measures precision, recall and MRR for semantic, BM25, hybrid and reranked retrieval.
            </EmptyState>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
              <ul className="space-y-1">
                {runs.data?.items.map((r) => (
                  <li key={r.id}>
                    <button onClick={() => setSelected(r.id)} className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${activeRun === r.id ? "border-accent/35 bg-accent/10" : "border-transparent hover:bg-surface-2/70"}`}>
                      <p className="truncate text-[13px] font-medium">{r.name}</p>
                      <p className="flex items-center gap-2 text-xs text-fg-subtle"><StatusBadge status={r.status} /> {r.item_count} questions, {timeAgo(r.created_at)}</p>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="min-w-0">{activeRun && <RunDetail key={activeRun} id={activeRun} />}</div>
            </div>
          )}
        </TabPanel>
      </Tabs>
      <NewRunDialog open={creating} onOpenChange={setCreating} onCreated={() => { setSelected(null); void runs.reload(); }} />
    </PageContainer>
  );
}
