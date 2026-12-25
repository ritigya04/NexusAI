import { ArrowRight, Binary, CheckCircle2, ChevronDown, FileText, GitMerge, Sparkles, Split, Workflow } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { LandingBackdrop } from "@/components/marketing/landing-backdrop";
import { EvidenceChip } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const LEGEND = [
  { color: "bg-docs", label: "Documentation" },
  { color: "bg-logs", label: "Logs" },
  { color: "bg-incident", label: "Past incidents" },
  { color: "bg-code", label: "Code and commits" },
];

/* Each stage has its own hue so the sequence reads left to right; the colors are theme tokens. */
const PIPELINE: { title: string; body: string; icon: typeof FileText; tone: string; visual: ReactNode }[] = [
  {
    title: "Parse by structure",
    body: "PDF pages, DOCX headings and Markdown sections are kept, so every passage can be cited to the exact page or section.",
    icon: FileText,
    tone: "text-docs border-docs/40 bg-docs/10",
    visual: (
      <div className="flex items-center gap-2" aria-hidden>
        <span className="grid h-10 w-8 place-items-center rounded-md border border-line bg-surface-2"><FileText className="h-4 w-4 text-fg-subtle" /></span>
        <span className="h-px w-3 bg-line-strong" />
        <span className="flex flex-col gap-1">{[14, 11, 13].map((w) => <span key={w} className="h-2 rounded-sm bg-docs/40" style={{ width: `${w * 4}px` }} />)}</span>
      </div>
    ),
  },
  {
    title: "Embed and index",
    body: "Each passage becomes a BGE embedding in Qdrant, tagged with its organization so no query can cross tenants.",
    icon: Binary,
    tone: "text-ai border-ai/40 bg-ai/10",
    visual: (
      <div className="flex items-center gap-2" aria-hidden>
        <span className="grid grid-cols-4 gap-1">{Array.from({ length: 12 }).map((_, i) => <span key={i} className={cn("h-1.5 w-1.5 rounded-full", [1, 6, 9].includes(i) ? "bg-ai" : "bg-line-strong")} />)}</span>
        <ArrowRight className="h-3.5 w-3.5 text-fg-subtle" />
        <span className="rounded-md border border-line bg-surface-2 px-2 py-1 font-mono text-[11px] text-fg-muted">Qdrant</span>
      </div>
    ),
  },
  {
    title: "Retrieve two ways",
    body: "Semantic search finds meaning; BM25 finds exact identifiers like PAY_TIMEOUT_504 that embeddings miss.",
    icon: Split,
    tone: "text-logs border-logs/40 bg-logs/10",
    visual: (
      <div className="flex items-center gap-2 font-mono text-[11px]" aria-hidden>
        <span className="rounded-md border border-docs/40 bg-docs/10 px-2 py-1 text-docs">Semantic</span>
        <span className="text-fg-subtle">+</span>
        <span className="rounded-md border border-logs/40 bg-logs/10 px-2 py-1 text-logs">BM25</span>
      </div>
    ),
  },
  {
    title: "Fuse and rerank",
    body: "Reciprocal Rank Fusion merges both lists, then a cross-encoder reads question and passage together to reorder them.",
    icon: GitMerge,
    tone: "text-ai border-ai/40 bg-ai/10",
    visual: (
      <div className="flex flex-col gap-1" aria-hidden>
        {[44, 34, 26].map((w, i) => (
          <span key={w} className="flex items-center gap-1.5">
            <span className="w-3 font-mono text-[10px] text-fg-subtle">{i + 1}</span>
            <span className="h-1.5 rounded-full bg-ai/60" style={{ width: `${w * 1.6}px` }} />
          </span>
        ))}
      </div>
    ),
  },
  {
    title: "Answer with citations",
    body: "The model may only use the retrieved passages, must cite them, and says plainly when they are not enough.",
    icon: Sparkles,
    tone: "text-code border-code/40 bg-code/10",
    visual: (
      <div className="flex items-center gap-1.5" aria-hidden>
        <EvidenceChip id="S1" />
        <EvidenceChip id="S2" />
        <EvidenceChip id="S3" />
        <CheckCircle2 className="h-4 w-4 text-code" />
      </div>
    ),
  },
];

function PillLink({ href, children, primary }: { href: string; children: ReactNode; primary?: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-medium transition-[box-shadow,border-color,background-color] sm:h-11",
        primary
          ? "bg-accent text-accent-fg shadow-[0_8px_28px_-10px_var(--accent)] hover:shadow-glow"
          : "glass text-fg hover:border-line-strong",
      )}
    >
      {children}
    </Link>
  );
}

export default function LandingPage() {
  return (
    <>
      <LandingBackdrop fadeTargetId="how-it-works" />
      <section className="relative z-10 flex min-h-[100svh] flex-col px-5 pt-20 pb-6 sm:px-8 lg:px-12">
        <div className="flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 sm:gap-5 lg:max-w-[56%]">
          <span className="glass inline-flex w-fit max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-xs text-fg-muted">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-code shadow-[0_0_6px_var(--code)]" aria-hidden />
            <span>Knowledge and incident intelligence for engineering teams</span>
          </span>
          <h1 className="bg-[linear-gradient(180deg,var(--fg)_30%,color-mix(in_srgb,var(--fg)_72%,var(--ai))_100%)] bg-clip-text text-[2.6rem] leading-[1.02] font-semibold tracking-[-0.035em] text-transparent min-[400px]:text-5xl sm:text-6xl lg:text-[clamp(2.75rem,4.4vw,4.75rem)]">
            Answers your <br className="hidden lg:inline" />
            engineers can check.
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-fg-muted sm:text-lg lg:max-w-[38rem]">
            NexusAI reads your runbooks, deployment logs, past incidents and repositories, then answers with the evidence attached.
            When the evidence is not there, it says so.
          </p>
          <div className="mt-1 flex flex-col gap-3 sm:flex-row">
            <PillLink href="/register" primary>Create a workspace <ArrowRight className="h-4 w-4" aria-hidden /></PillLink>
            <PillLink href="#how-it-works">How it works</PillLink>
          </div>
          <ul className="flex flex-wrap gap-2 text-xs text-fg-muted sm:gap-x-5 sm:gap-y-2" aria-label="Evidence sources">
            {LEGEND.map((l) => (
              <li key={l.label} className="glass flex items-center gap-2 rounded-full px-2.5 py-1 sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
                <span className={`h-2 w-2 rounded-full ${l.color}`} />{l.label}
              </li>
            ))}
          </ul>
        </div>
        <a href="#how-it-works" className="mx-auto mt-6 flex flex-col items-center gap-1 text-xs text-fg-subtle transition-colors hover:text-fg sm:mt-2">
          Scroll to explore
          <ChevronDown className="h-4 w-4 motion-safe:animate-[nexus-float_2.4s_ease-in-out_infinite]" aria-hidden />
        </a>
      </section>

      <section id="how-it-works" className="relative z-10 scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto mb-12 max-w-2xl space-y-4 text-center">
            <span className="glass inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs text-fg-muted">
              <Workflow className="h-3.5 w-3.5 text-accent" aria-hidden /> Retrieval pipeline, five stages
            </span>
            <h2 className="text-3xl font-semibold tracking-[-0.03em] sm:text-5xl">How an answer is built</h2>
            <p className="text-base text-fg-muted">Five stages run for every question. Each one is measured in the evaluation suite.</p>
          </div>
          <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-5 lg:gap-4">
            {PIPELINE.map((p, i) => (
              <li key={p.title} className="relative">
                {/* Connector to the next stage: a hairline with light travelling along it (transform only). */}
                {i < PIPELINE.length - 1 && (
                  <span aria-hidden className="absolute top-1/2 -right-4 z-0 hidden h-px w-4 overflow-hidden bg-line-strong lg:block">
                    <span className="absolute inset-0 bg-[linear-gradient(90deg,transparent,var(--accent),transparent)] motion-safe:animate-[nexus-flow_2.4s_linear_infinite]" />
                  </span>
                )}
                <div className="glass edge-glow relative flex h-full flex-col gap-4 rounded-2xl px-5 pt-7 pb-5">
                  <span className={cn("absolute -top-3 left-5 inline-flex h-6 items-center rounded-full border bg-surface px-2.5 font-mono text-xs font-medium", p.tone)}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className={cn("grid h-10 w-10 place-items-center rounded-xl border", p.tone)}>
                    <p.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <div className="space-y-2">
                    <h3 className="text-[15px] font-semibold tracking-[-0.01em]">{p.title}</h3>
                    <p className="text-[13px] leading-relaxed text-fg-muted">{p.body}</p>
                  </div>
                  <div className="mt-auto flex min-h-16 items-center rounded-xl border border-line bg-surface-2/50 px-3 py-3">{p.visual}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="relative z-10 mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:px-8 lg:grid-cols-[1fr_1.15fr]">
        <div className="space-y-5">
          <span className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> Incident intelligence and agentic reporting
          </span>
          <h2 className="text-3xl font-semibold tracking-[-0.03em] sm:text-5xl">Facts and guesses, kept apart</h2>
          <p className="text-[15px] leading-relaxed text-fg-muted">
            The investigation agent reads the logs, searches your runbooks and past incidents, and checks recent commits. Its report
            separates what the evidence states from what might explain it.
          </p>
          <p className="text-[15px] leading-relaxed text-fg-muted">
            A claim without evidence cannot be labelled a fact; the code moves it to hypotheses. Creating a GitHub issue waits for a
            person to approve it.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <span className="glass inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs text-fg-muted"><span className="h-1.5 w-1.5 rounded-full bg-success" />Evidence-backed</span>
            <span className="glass inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs text-fg-muted"><span className="h-1.5 w-1.5 rounded-full bg-accent" />Human approval for actions</span>
          </div>
        </div>
        <figure className="glass edge-glow rounded-2xl text-[13px]" aria-label="Example investigation report">
          <figcaption className="flex items-center gap-2.5 border-b border-line px-5 py-4 text-sm font-medium">
            <span className="h-2 w-2 rounded-full bg-success shadow-[0_0_8px_var(--success)]" aria-hidden />
            <FileText className="h-4 w-4 text-fg-subtle" aria-hidden />
            Example report for “Checkout returns 503 after deploy”
          </figcaption>
          <div className="space-y-5 p-5">
            <div className="space-y-2">
              <p className="font-semibold">Verified facts</p>
              {[["The log shows 214 QueuePool timeout errors in 6 minutes.", "L2"], ["Commit 9f2c1e reduced DB_POOL_SIZE from 30 to 10.", "G1"]].map(([t, id]) => (
                <p key={id} className="flex items-center justify-between gap-4 rounded-lg border border-line border-l-[3px] border-l-success bg-surface-2/50 px-3 py-2.5">
                  {t} <EvidenceChip id={id!} />
                </p>
              ))}
            </div>
            <div className="space-y-2">
              <p className="font-semibold">Hypotheses</p>
              <p className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-warning/60 bg-warning/5 px-3 py-2.5">
                <span>The smaller pool cannot absorb peak checkout traffic.</span>
                <span className="flex items-center gap-1.5">
                  <span className="rounded-full border border-warning/40 px-2 py-0.5 text-[11px] text-warning">Medium confidence</span>
                  <EvidenceChip id="G1" /><EvidenceChip id="I3" />
                </span>
              </p>
            </div>
            <div className="space-y-2">
              <p className="font-semibold">Recommended action</p>
              <p className="flex items-center justify-between gap-4 rounded-lg border border-line border-l-[3px] border-l-accent bg-surface-2/50 px-3 py-2.5">
                Restore DB_POOL_SIZE to 30 and restart checkout, per the database runbook. <EvidenceChip id="K1" />
              </p>
            </div>
          </div>
          <p className="border-t border-line px-5 py-3 text-xs text-fg-subtle">
            A proposed GitHub issue waits here until a person approves it.
          </p>
        </figure>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-4 pb-16 sm:px-8">
        <div className="glass edge-glow flex flex-col gap-6 rounded-2xl px-6 py-8 sm:flex-row sm:items-center sm:px-8">
          <div className="flex-1 space-y-1.5">
            <h2 className="text-xl font-semibold tracking-[-0.02em] sm:text-2xl">Bring your documentation. Ask the first question in minutes.</h2>
            <p className="text-sm text-fg-muted">Upload a runbook, paste a failing deploy log, or connect a repository.</p>
          </div>
          <PillLink href="/register" primary>Create a workspace <ArrowRight className="h-4 w-4" aria-hidden /></PillLink>
        </div>
      </section>
    </>
  );
}
