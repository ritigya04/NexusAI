"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/api";
import type { SearchResponse } from "@/lib/types";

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
      <form onSubmit={run} className="flex flex-col gap-2 sm:flex-row">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Try an error code, a config key or a question" aria-label="Search query" className="flex-1" />
        <Select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Retrieval mode" className="sm:w-40">
          <option value="hybrid">Hybrid (RRF)</option>
          <option value="dense">Semantic only</option>
          <option value="sparse">BM25 only</option>
        </Select>
        <label className="flex h-8 items-center gap-2 px-1 text-[13px] text-fg-muted">
          <input type="checkbox" checked={rerank} onChange={(e) => setRerank(e.target.checked)} className="accent-[var(--accent)]" />
          Rerank
        </label>
        <Button type="submit" variant="primary" loading={loading}>Search</Button>
      </form>
      {error && <ErrorState error={new Error(error)} />}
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
            <ol className="divide-y divide-line rounded-lg border border-line bg-surface">
              {result.hits.map((h, i) => (
                <li key={h.chunk_id} className="space-y-1.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className="font-mono text-fg-subtle">#{i + 1}</span>
                    <Link href={`/knowledge/${h.document_id}`} className="font-medium text-docs hover:underline">{h.title}</Link>
                    {h.page && <span className="text-fg-subtle">page {h.page}</span>}
                    {h.section && <span className="truncate text-fg-subtle">{h.section}</span>}
                    <span className="ml-auto flex gap-3 font-mono text-fg-subtle">
                      <span>semantic {h.dense_rank ?? "–"}</span>
                      <span>bm25 {h.sparse_rank ?? "–"}</span>
                      {h.rerank_score !== null && <span>rerank {h.rerank_score.toFixed(2)}</span>}
                    </span>
                  </div>
                  <p className="line-clamp-3 text-[13px] text-fg-muted">{h.text}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
