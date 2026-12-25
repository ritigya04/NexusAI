"use client";

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ActionCard } from "@/components/agents/approval-panel";
import { Badge, EvidenceChip } from "@/components/ui/badge";
import { Notice } from "@/components/ui/feedback";
import type { Report } from "@/lib/types";
import { cn, formatDateTime, provenanceOf } from "@/lib/utils";

const confidenceTone = { high: "success", medium: "warning", low: "neutral" } as const;
const borderByProvenance = { docs: "border-docs", logs: "border-logs", incident: "border-incident", code: "border-code" } as const;
const priorityLabel = { now: "Do now", next: "Next", later: "Later" } as const;

function Evidence({ ids, onShow }: { ids: string[]; onShow: (id: string) => void }) {
  if (!ids.length) return <span className="text-[11px] text-fg-subtle">no cited evidence</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {ids.map((id) => <EvidenceChip key={id} id={id} onClick={() => onShow(id)} />)}
    </span>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-[13px] font-semibold">{title}</h3>
        <p className="text-xs text-fg-subtle">{hint}</p>
      </div>
      {children}
    </section>
  );
}

/**
 * The investigation report. Verified facts, hypotheses and recommendations are visually separated, and every
 * item shows provenance-colored evidence ids (L logs, K docs, I incidents, G commits) that open the evidence.
 */
export function ReportView({ report }: { report: Report }) {
  const [shown, setShown] = useState<string | null>(null);
  const ev = report.evidence;
  const all = [
    ...(ev?.logs ?? []).map((e) => ({ id: e.id, node: <p>{e.statement}</p> })),
    ...(ev?.knowledge ?? []).map((e) => ({
      id: e.id,
      node: (
        <div className="space-y-1">
          <Link href={`/knowledge/${e.document_id}`} className="font-medium text-docs hover:underline">{e.title}</Link>
          <span className="ml-2 text-fg-subtle">{[e.page && `page ${e.page}`, e.section].filter(Boolean).join(", ")}</span>
          <p className="line-clamp-4 text-fg-muted">{e.snippet}</p>
        </div>
      ),
    })),
    ...(ev?.incidents ?? []).map((e) => ({
      id: e.id,
      node: (
        <div className="space-y-1">
          <Link href={`/incidents/${e.incident_id}`} className="font-medium text-incident hover:underline">{e.title}</Link>
          <span className="ml-2 text-fg-subtle">{e.status}, similarity {e.similarity.toFixed(2)}</span>
          {e.resolution && <p className="text-fg-muted">Resolution: {e.resolution}</p>}
        </div>
      ),
    })),
    ...(ev?.github ?? []).map((e) => ({
      id: e.id,
      node: (
        <p>
          <span className="font-mono text-code">{e.sha}</span> {e.message}{" "}
          {e.html_url && <a href={e.html_url} target="_blank" rel="noreferrer" className="inline-flex items-center text-accent"><ExternalLink className="h-3 w-3" /></a>}
        </p>
      ),
    })),
  ];
  const show = (id: string) => {
    setShown(id);
    requestAnimationFrame(() => document.getElementById(`evidence-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <div className="space-y-6">
        {report.mode === "evidence_only" && (
          <Notice tone="warning">
            No language model is configured, so this report lists only verified evidence without hypotheses or recommendations.
            Set GEMINI_API_KEY on the backend and run the investigation again.
          </Notice>
        )}
        {report.summary && <p className="text-[15px] leading-relaxed">{report.summary}</p>}

        <Section title="Verified facts" hint="Stated directly by logs, documents, past incidents or commits. Each one cites its evidence.">
          <ul className="space-y-2">
            {report.verified_facts?.map((f, i) => (
              <li key={i} className="flex flex-col gap-1 border-l-2 border-success pl-3 text-[13px] sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <span>{f.statement}</span>
                <Evidence ids={f.evidence} onShow={show} />
              </li>
            ))}
          </ul>
        </Section>

        {!!report.hypotheses?.length && (
          <Section
            title="Hypotheses"
            hint={`Possible explanations, not confirmed root causes.${report.demoted_facts ? ` ${report.demoted_facts} claim(s) without evidence were moved here automatically.` : ""}`}
          >
            <ul className="space-y-3">
              {report.hypotheses.map((h, i) => (
                <li key={i} className="space-y-1 border-l-2 border-dashed border-warning pl-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={confidenceTone[h.confidence]}>{h.confidence} confidence</Badge>
                    <Evidence ids={h.evidence} onShow={show} />
                  </div>
                  <p>{h.statement}</p>
                  {h.how_to_verify && <p className="text-xs text-fg-muted">To verify: {h.how_to_verify}</p>}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {!!report.recommended_actions?.length && (
          <Section title="Recommended actions" hint="Steps for the on-call engineer. NexusAI does not run these.">
            <ul className="divide-y divide-line rounded-md border border-line">
              {report.recommended_actions.map((a, i) => (
                <li key={i} className="space-y-1 px-3 py-2.5 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={a.priority === "now" ? "danger" : a.priority === "next" ? "warning" : "neutral"}>{priorityLabel[a.priority]}</Badge>
                    <span className="font-medium">{a.action}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-fg-muted">{a.rationale}</p>
                    <Evidence ids={a.evidence} onShow={show} />
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {!!report.missing_information?.length && (
          <Section title="Missing information" hint="Data that would make this investigation more certain.">
            <ul className="list-disc space-y-1 pl-5 text-[13px] text-fg-muted">
              {report.missing_information.map((m, i) => <li key={i}>{m}</li>)}
            </ul>
          </Section>
        )}

        {!!report.actions?.length && (
          <Section title="External actions" hint="Proposed by the agent and gated by human approval.">
            <div className="space-y-2">{report.actions.map((a) => <ActionCard key={a.id} action={a} />)}</div>
          </Section>
        )}
        {!!report.errors?.length && (
          <p className="text-xs text-fg-subtle">Partial results: {report.errors.join("; ")}</p>
        )}
        <p className="text-xs text-fg-subtle">
          Generated {formatDateTime(report.generated_at)}
          {report.agent_run_id && <> by <Link href={`/agents/${report.agent_run_id}`} className="text-accent hover:underline">agent run</Link></>}
        </p>
      </div>

      <aside className="space-y-2 xl:sticky xl:top-4 xl:self-start" aria-label="Evidence">
        <h3 className="text-[13px] font-semibold">Evidence ({all.length})</h3>
        <ul className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
          {all.map((e) => (
            <li
              key={e.id}
              id={`evidence-${e.id}`}
              className={cn(
                "flex gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors",
                shown === e.id ? `${borderByProvenance[provenanceOf(e.id)]} bg-surface-2` : "border-line",
              )}
            >
              <EvidenceChip id={e.id} />
              <div className="min-w-0 flex-1">{e.node}</div>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
