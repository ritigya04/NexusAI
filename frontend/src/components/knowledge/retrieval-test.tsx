"use client";

import { ArrowRight, Search } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api";
import type { SearchResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Before the first search: how a query flows through hybrid retrieval. Labels only, no example numbers. */
function Schematic() {
  const stage = (title: string, detail: string, tone: string) => (
    <div className={cn("min-w-0 rounded-xl border bg-surface-2/50 px-4 py-3 shadow-edge", tone)}>
      <p className="text-[13px] font-medium text-fg">{title}</p>
      <p className="mt-0.5 text-xs text-fg-muted">{detail}</p>
    </div>
  );
  return (
    <div className="glass edge-glow rounded-xl p-5 sm:p-6">
      <p className="text-sm font-semibold text-fg">Ready for a retrieval test</p>
      <p className="mt-1 max-w-2xl text-[13px] text-fg-muted">
        Enter a query to see which passages each retriever finds, how fusion orders them, and the cross-encoder score for every hit.
      </p>
      <div className="mt-5 grid items-center gap-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
        <div className="grid gap-3">
          {stage("Semantic search", "Dense BGE embeddings in Qdrant", "border-accent/35")}
          {stage("Keyword search", "BM25 over exact tokens and identifiers", "border-logs/35")}
        </div>
        <ArrowRight className="mx-auto h-4 w-4 rotate-90 text-fg-subtle lg:rotate-0" aria-hidden />
        {stage("Reciprocal Rank Fusion", "Merges both ranked lists (k = 60)", "border-line-strong")}
        <ArrowRight className="mx-auto h-4 w-4 rotate-90 text-fg-subtle lg:rotate-0" aria-hidden />
        {stage("Cross-encoder rerank", "Reads query and passage together", "border-ai/40")}
      </div>
    </div>
  );
}

/** Shows exactly what the retriever returns for a query, with dense/BM25 ranks and rerank scores. */
export function RetrievalTest() {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("hybrid");
  const [rerank, setRerank] = useState(true);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function run(e: FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError(null);
    try {
      setResult(await api.post<SearchResponse>("/search", { query, mode, rerank, top_k: 8 }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={run} className="glass flex flex-col gap-2 rounded-xl p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Try an error code, a config key or a question" aria-label="Search query" className="pl-9" />
        </div>
        <Select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Retrieval mode" className="sm:w-44">
          <option value="hybrid">Hybrid (RRF)</option>
          <option value="dense">Semantic only</option>
          <option value="sparse">BM25 only</option>
        </Select>
        <Switch checked={rerank} onChange={setRerank}>Rerank</Switch>
        <Button type="submit" variant="primary" loading={loading}>Search</Button>
      </form>
      {error && <ErrorState error={new Error(error)} />}
      {!result && !error && <Schematic />}
      {result && (
        <div className="space-y-3">
          <p className="text-xs text-fg-subtle">
            {result.candidates.dense ?? 0} semantic and {result.candidates.sparse ?? 0} keyword candidates, fused to{" "}
            {result.candidates.fused ?? 0}
            {result.reranked ? ", then reranked" : ""}. Timings:{" "}
            {Object.entries(result.timings_ms).map(([k, v]) => `${k} ${v} ms`).join(", ")}
          </p>
          {result.hits.length === 0 ? (
            <EmptyState icon={Search} title="No matching passages">Upload documents that cover this topic, or try different wording.</EmptyState>
          ) : (
            <ol className="space-y-2.5">
              {result.hits.map((h, i) => (
                <li key={h.chunk_id} className="glass space-y-2 rounded-xl px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                    <span className="font-mono text-fg-subtle">#{i + 1}</span>
                    <Link href={`/knowledge/${h.document_id}`} className="font-medium text-fg hover:text-accent">{h.title}</Link>
                    {h.page && <span className="text-fg-subtle">page {h.page}</span>}
                    {h.section && <span className="truncate text-fg-subtle">{h.section}</span>}
                    <span className="flex flex-wrap gap-1.5 font-mono sm:ml-auto">
                      <span className="rounded-md border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-accent">semantic #{h.dense_rank ?? "–"}</span>
                      <span className="rounded-md border border-logs/35 bg-logs/10 px-1.5 py-0.5 text-logs">BM25 #{h.sparse_rank ?? "–"}</span>
                      {h.rerank_score !== null && <span className="rounded-md border border-ai/35 bg-ai/10 px-1.5 py-0.5 text-ai">rerank {h.rerank_score.toFixed(2)}</span>}
                    </span>
                  </div>
                  <p className="line-clamp-3 text-[13px] leading-relaxed text-fg-muted">{h.text}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
