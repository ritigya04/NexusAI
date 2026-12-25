"use client";

import { BookText, FileCode2, FileText, MoreHorizontal, RefreshCw, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { RetrievalTest } from "@/components/knowledge/retrieval-test";
import { UploadZone } from "@/components/knowledge/upload-zone";
import { useSession } from "@/components/session";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/menu";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi, useDebounced } from "@/lib/hooks";
import type { DocumentItem, Page } from "@/lib/types";
import { formatBytes, timeAgo } from "@/lib/utils";

const PAGE_SIZE = 25;

export default function KnowledgePage() {
  const { can } = useSession();
  const { notify } = useToast();
  const [tab, setTab] = useState("documents");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [offset, setOffset] = useState(0);
  const [toDelete, setToDelete] = useState<DocumentItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const query = useDebounced(q);
  const docs = useApi<Page<DocumentItem>>(
    "/documents",
    { q: query, status, limit: PAGE_SIZE, offset },
    { pollMs: 2000, shouldPoll: (d) => Boolean(d?.items.some((x) => x.status === "queued" || x.status === "processing")) },
  );
  const canWrite = can("member");

  async function reprocess(doc: DocumentItem) {
    try {
      await api.post(`/documents/${doc.id}/reprocess`);
      notify(`Reprocessing ${doc.title}`);
      void docs.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/documents/${toDelete.id}`);
      notify(`Deleted ${toDelete.title}`);
      setToDelete(null);
      void docs.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setDeleting(false);
    }
  }

  async function reindex() {
    try {
      const r = await api.post<{ documents: number; incidents: number }>("/documents/reindex");
      notify(`Re-indexing ${r.documents} documents and ${r.incidents} incidents`);
      setReindexing(false);
      void docs.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  const items = docs.data?.items ?? [];
  const total = docs.data?.total ?? 0;

  return (
    <PageContainer>
      <PageHeader
        title="Knowledge Base"
        description="Documents the assistant and the investigation agent can cite. Each file is split into passages, embedded and indexed for hybrid search."
        actions={can("admin") && <Button onClick={() => setReindexing(true)}><RefreshCw className="h-4 w-4" /> Rebuild index</Button>}
      />
      <Tabs value={tab} onValueChange={setTab} tabs={[
        { value: "documents", label: <span className="inline-flex items-center gap-2">Documents{docs.data && <span className="rounded-full bg-accent/15 px-1.5 text-[11px] font-medium text-accent tabular-nums">{total}</span>}</span> },
        { value: "search", label: "Retrieval test" },
      ]}>
        <TabPanel value="documents" className="space-y-4">
          <UploadZone disabled={!canWrite} onUploaded={() => { setOffset(0); void docs.reload(); }} />
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative sm:w-80">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
              <Input value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder="Filter by title or filename" aria-label="Filter documents" className="pl-9" />
            </div>
            <Select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} aria-label="Status" className="sm:w-44">
              <option value="">All statuses</option>
              <option value="ready">Ready</option>
              <option value="processing">Processing</option>
              <option value="queued">Queued</option>
              <option value="failed">Failed</option>
            </Select>
            {docs.data && total > 0 && (
              <span className="w-fit rounded-full border border-line px-3 py-1 text-xs text-fg-muted tabular-nums sm:ml-auto">
                {total} {total === 1 ? "file" : "files"}
                {total <= PAGE_SIZE && `, ${items.reduce((n, d) => n + d.chunk_count, 0)} chunks indexed`}
              </span>
            )}
          </div>
          {docs.error && <ErrorState error={docs.error} onRetry={docs.reload} />}
          <div className="glass overflow-x-auto rounded-xl">
            {docs.loading && !docs.data ? (
              <SkeletonRows />
            ) : items.length === 0 ? (
              <EmptyState icon={BookText} title={q || status ? "No documents match these filters" : "No documents yet"}>
                {q || status ? "Clear the filters to see every document." : "Upload runbooks, API references or postmortems to start asking questions about them."}
              </EmptyState>
            ) : (
              <table className="w-full text-[13px]">
                <thead className="border-b border-line bg-surface-2/40 text-left text-xs text-fg-subtle">
                  <tr>
                    <th className="px-5 py-3 font-medium">Title</th>
                    <th className="hidden px-4 py-3 font-medium md:table-cell">Status</th>
                    <th className="hidden px-4 py-3 text-right font-medium sm:table-cell">Chunks</th>
                    <th className="hidden px-4 py-3 text-right font-medium lg:table-cell">Size</th>
                    <th className="hidden px-4 py-3 font-medium lg:table-cell">Added</th>
                    <th className="w-12"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {items.map((d) => (
                    <tr key={d.id} className="transition-colors hover:bg-accent/5">
                      <td className="max-w-0 px-5 py-3">
                        <Link href={`/knowledge/${d.id}`} className="flex min-h-8 items-center gap-3 hover:text-accent">
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2/60">
                            {d.source_type === "github" ? <FileCode2 className="h-4 w-4 text-code" /> : <FileText className="h-4 w-4 text-docs" />}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{d.title}</span>
                            <span className="flex items-center gap-2 text-xs text-fg-subtle">
                              <span className="uppercase">{d.content_type}</span>
                              <span className="md:hidden"><StatusBadge status={d.status} /></span>
                            </span>
                          </span>
                        </Link>
                        {d.status === "failed" && <p className="mt-1 truncate pl-11 text-xs text-danger">{d.error_message}</p>}
                      </td>
                      <td className="hidden px-4 py-3 md:table-cell"><StatusBadge status={d.status} /></td>
                      <td className="hidden px-4 py-3 text-right tabular-nums sm:table-cell">{d.chunk_count}</td>
                      <td className="hidden px-4 py-3 text-right text-fg-muted tabular-nums lg:table-cell">{formatBytes(d.size_bytes)}</td>
                      <td className="hidden px-4 py-3 text-fg-muted lg:table-cell">{timeAgo(d.created_at)}</td>
                      <td className="px-2 py-3 text-right">
                        {canWrite && (
                          <Menu trigger={<Button variant="ghost" size="icon" aria-label={`Actions for ${d.title}`}><MoreHorizontal className="h-4 w-4" /></Button>}>
                            <MenuItem onSelect={() => void reprocess(d)}><RefreshCw className="h-3.5 w-3.5" /> Reprocess</MenuItem>
                            <MenuItem danger onSelect={() => setToDelete(d)}><Trash2 className="h-3.5 w-3.5" /> Delete</MenuItem>
                          </Menu>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span>{offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}</span>
              <div className="flex gap-2">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</Button>
                <Button size="sm" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
              </div>
            </div>
          )}
        </TabPanel>
        <TabPanel value="search">
          <RetrievalTest />
        </TabPanel>
      </Tabs>
      <ConfirmDialog
        open={reindexing}
        onOpenChange={setReindexing}
        title="Rebuild the search index"
        description="Every document is re-parsed and re-embedded, and every incident is re-indexed. Use this after the vector database was reset or the embedding model changed. Search results are incomplete until it finishes."
        confirmLabel="Rebuild index"
        onConfirm={() => void reindex()}
      />
      <ConfirmDialog
        open={Boolean(toDelete)}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Delete document"
        description={`"${toDelete?.title}" and its ${toDelete?.chunk_count ?? 0} indexed passages will be removed. Past answers keep their citation text.`}
        confirmLabel="Delete document"
        onConfirm={() => void confirmDelete()}
        loading={deleting}
      />
    </PageContainer>
  );
}
