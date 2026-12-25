"use client";

import { Plus, Siren } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { CreateIncidentDialog } from "@/components/incidents/create-incident";
import { useSession } from "@/components/session";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { useApi, useDebounced } from "@/lib/hooks";
import type { Incident, Page } from "@/lib/types";
import { timeAgo } from "@/lib/utils";

const PAGE_SIZE = 25;

export default function IncidentsPage() {
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const [offset, setOffset] = useState(0);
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
        actions={can("member") && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" /> New incident</Button>}
      />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <Input value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder="Search title, description or service" aria-label="Search incidents" className="sm:max-w-xs" />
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
      </div>
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        {list.loading && !list.data ? (
          <SkeletonRows />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Siren}
            title={filtered ? "No incidents match these filters" : "No incidents recorded"}
            action={!filtered && can("member") ? <Button onClick={() => setOpen(true)}>Record an incident</Button> : undefined}
          >
            {filtered ? "Clear the filters to see every incident." : "Resolved incidents become searchable history that future investigations learn from."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={i.id}>
                <Link href={`/incidents/${i.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-surface-2 sm:flex-nowrap">
                  <SeverityBadge severity={i.severity} />
                  <span className="min-w-0 flex-1 basis-full truncate text-[13px] font-medium sm:basis-auto">{i.title}</span>
                  {i.service && <span className="text-xs text-fg-subtle">{i.service}</span>}
                  {i.category && i.category !== "unknown" && <Badge>{i.category}</Badge>}
                  {i.has_report && <Badge tone="accent">report</Badge>}
                  <StatusBadge status={i.status} />
                  <span className="w-20 text-right text-xs text-fg-subtle">{timeAgo(i.created_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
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
