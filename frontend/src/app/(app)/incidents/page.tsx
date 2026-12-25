"use client";

import { FileText, LayoutGrid, List, Plus, RefreshCw, Search, Siren } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { CreateIncidentDialog } from "@/components/incidents/create-incident";
import { useSession } from "@/components/session";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { useApi, useDebounced } from "@/lib/hooks";
import type { Incident, Page } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";

const PAGE_SIZE = 25;

export default function IncidentsPage() {
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<"list" | "grid">("list");
  const query = useDebounced(q);
  const list = useApi<Page<Incident>>("/incidents", { q: query, status, severity, limit: PAGE_SIZE, offset });
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const filtered = Boolean(q || status || severity);

  return (
    <PageContainer>
      <PageHeader
        title="Incident Intelligence"
        description="Record incidents with their logs. NexusAI extracts the errors, finds similar past incidents and relevant runbooks, and drafts an evidence-backed report."
        actions={can("member") && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> New incident</Button>}
      />
      <div className="mb-5 flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative lg:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder="Search title, description or service" aria-label="Search incidents" className="pl-9" />
        </div>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }} aria-label="Status" className="sm:w-40">
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="investigating">Investigating</option>
          <option value="mitigated">Mitigated</option>
          <option value="resolved">Resolved</option>
        </Select>
        <Select value={severity} onChange={(e) => { setSeverity(e.target.value); setOffset(0); }} aria-label="Severity" className="sm:w-36">
          <option value="">All severities</option>
          <option value="sev1">SEV1</option>
          <option value="sev2">SEV2</option>
          <option value="sev3">SEV3</option>
          <option value="sev4">SEV4</option>
        </Select>
        <div className="flex items-center gap-2 lg:ml-auto">
          <Segmented label="Layout" value={view} onChange={setView} className="hidden sm:inline-flex"
            options={[{ value: "list", label: <List className="h-4 w-4" aria-hidden />, title: "List" }, { value: "grid", label: <LayoutGrid className="h-4 w-4" aria-hidden />, title: "Grid" }]} />
          <Button size="icon" onClick={() => void list.reload()} aria-label="Refresh incidents" title="Refresh">
            <RefreshCw className={cn("h-4 w-4", list.loading && "motion-safe:animate-spin")} aria-hidden />
          </Button>
        </div>
      </div>
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.loading && !list.data ? (
        <div className="glass overflow-hidden rounded-xl"><SkeletonRows /></div>
      ) : items.length === 0 ? (
        <div className="glass rounded-xl">
          <EmptyState
            icon={Siren}
            title={filtered ? "No incidents match these filters" : "No incidents recorded"}
            action={!filtered && can("member") ? <Button onClick={() => setOpen(true)}>Record an incident</Button> : undefined}
          >
            {filtered ? "Clear the filters to see every incident." : "Resolved incidents become searchable history that future investigations learn from."}
          </EmptyState>
        </div>
      ) : (
        <ul className={cn("grid gap-3", view === "grid" && "sm:grid-cols-2 xl:grid-cols-3")}>
          {items.map((i) => (
            <li key={i.id}>
              <Link href={`/incidents/${i.id}`}
                className={cn(
                  "glass group flex h-full gap-3 rounded-xl px-4 py-4 transition-[border-color,box-shadow] hover:border-accent/40 hover:shadow-[var(--edge),0_0_28px_-14px_var(--accent)] sm:px-5",
                  view === "grid" ? "flex-col" : "flex-col sm:flex-row sm:items-center",
                )}>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-start gap-3">
                    <SeverityBadge severity={i.severity} />
                    <span className="min-w-0 flex-1 text-[15px] leading-snug font-medium group-hover:text-accent">{i.title}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {i.service && <Badge>{i.service}</Badge>}
                    {i.category && i.category !== "unknown" && <Badge>{i.category}</Badge>}
                    <StatusBadge status={i.status} />
                    <span className="ml-1 text-xs text-fg-subtle">{timeAgo(i.created_at)}</span>
                  </div>
                </div>
                {i.has_report && (
                  <span className="inline-flex h-8 w-fit shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface-2/60 px-2.5 text-xs text-fg-muted">
                    <FileText className="h-3.5 w-3.5 text-accent" aria-hidden /> Report ready
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {total > PAGE_SIZE && (
        <div className="mt-3 flex items-center justify-between text-xs text-fg-muted">
          <span>{offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}</span>
          <div className="flex gap-2">
            <Button size="sm" disabled={offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>Previous</Button>
            <Button size="sm" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
          </div>
        </div>
      )}
      <CreateIncidentDialog open={open} onOpenChange={setOpen} />
    </PageContainer>
  );
}
