"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

import { useSession } from "@/components/session";
import { StatusBadge } from "@/components/ui/badge";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState, Notice, Skeleton } from "@/components/ui/feedback";
import { KeyValue, PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Chunk, DocumentDetail, Page } from "@/lib/types";
import { formatBytes, formatDateTime, formatNumber } from "@/lib/utils";

const CHUNK_PAGE = 20;

export default function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useSession();
  const { notify } = useToast();
  const [chunkOffset, setChunkOffset] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const doc = useApi<DocumentDetail>(`/documents/${id}`, undefined, {
    pollMs: 2000,
    shouldPoll: (d) => d?.status === "queued" || d?.status === "processing",
  });
  const chunks = useApi<Page<Chunk>>(doc.data?.status === "ready" ? `/documents/${id}/chunks` : null, { limit: CHUNK_PAGE, offset: chunkOffset });
  const d = doc.data;

  async function remove() {
    setBusy(true);
    try {
      await api.delete(`/documents/${id}`);
      notify("Document deleted");
      router.push("/knowledge");
    } catch (e) {
      notify(errorMessage(e), "error");
      setBusy(false);
    }
  }

  async function reprocess() {
    try {
      await api.post(`/documents/${id}/reprocess`);
      notify("Reprocessing started");
      void doc.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  if (doc.error) return <PageContainer><BackLink href="/knowledge" label="Knowledge Base" /><ErrorState error={doc.error} onRetry={doc.reload} /></PageContainer>;
  if (!d) return <PageContainer><Skeleton className="mb-4 h-8 w-80" /><Skeleton className="h-48 w-full" /></PageContainer>;

  const meta = d.metadata as Record<string, string | number | undefined>;

  return (
    <PageContainer>
      <PageHeader
        back={<BackLink href="/knowledge" label="Knowledge Base" />}
        title={d.title}
        description={d.source_ref ? `Imported from GitHub: ${d.source_ref}` : d.filename}
        actions={
          can("member") && (
            <>
              <Button onClick={() => void reprocess()}>Reprocess</Button>
              <Button variant="danger" onClick={() => setConfirm(true)}>Delete</Button>
            </>
          )
        }
      />
      {d.status === "failed" && <div className="mb-6"><Notice tone="warning">Processing failed: {d.error_message}</Notice></div>}
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <Panel title="Details" bodyClassName="p-4">
          <KeyValue
            items={[
              { label: "Status", value: <StatusBadge status={d.status} /> },
              { label: "Type", value: d.content_type.toUpperCase() },
              { label: "Size", value: formatBytes(d.size_bytes) },
              { label: "Pages", value: d.page_count ?? "—" },
              { label: "Chunks", value: formatNumber(d.chunk_count) },
              { label: "Tokens (est.)", value: formatNumber(d.token_estimate) },
              { label: "Version", value: d.version },
              { label: "Embedding", value: <span className="font-mono text-xs">{String(meta.embedding_model ?? "—")}</span> },
              { label: "Processing", value: meta.processing_ms ? `${meta.processing_ms} ms` : "—" },
              { label: "Added", value: formatDateTime(d.created_at) },
              { label: "Processed", value: formatDateTime(d.processed_at) },
              { label: "SHA-256", value: <span className="font-mono text-xs break-all">{d.checksum_sha256.slice(0, 16)}…</span> },
            ]}
          />
        </Panel>
        <Panel title={`Indexed passages${chunks.data ? ` (${chunks.data.total})` : ""}`}>
          {d.status !== "ready" ? (
            <p className="px-4 py-8 text-[13px] text-fg-muted">
              {d.status === "failed" ? "No passages were indexed." : "Passages appear here when processing finishes."}
            </p>
          ) : chunks.loading && !chunks.data ? (
            <div className="space-y-3 p-4"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
          ) : (
            <>
              <ol className="divide-y divide-line">
                {chunks.data?.items.map((c) => (
                  <li key={c.id} className="space-y-1.5 px-4 py-3">
                    <p className="flex flex-wrap gap-x-3 text-xs text-fg-subtle">
                      <span className="font-mono">#{c.chunk_index}</span>
                      {c.page && <span>page {c.page}</span>}
                      {c.section && <span>{c.section}</span>}
                      <span>~{c.token_estimate} tokens</span>
                    </p>
                    <p className="text-[13px] whitespace-pre-wrap text-fg-muted">{c.text}</p>
                  </li>
                ))}
              </ol>
              {chunks.data && chunks.data.total > CHUNK_PAGE && (
                <div className="flex justify-end gap-2 border-t border-line px-4 py-2.5">
                  <Button size="sm" disabled={chunkOffset === 0} onClick={() => setChunkOffset(chunkOffset - CHUNK_PAGE)}>Previous</Button>
                  <Button size="sm" disabled={chunkOffset + CHUNK_PAGE >= chunks.data.total} onClick={() => setChunkOffset(chunkOffset + CHUNK_PAGE)}>Next</Button>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Delete document" description="The file, its passages and its vectors are removed permanently." confirmLabel="Delete document" onConfirm={() => void remove()} loading={busy} />
    </PageContainer>
  );
}
