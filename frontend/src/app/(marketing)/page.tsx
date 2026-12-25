import Link from "next/link";

import { HeroVisual } from "@/components/marketing/hero-visual";
import { EvidenceChip } from "@/components/ui/badge";

const LEGEND = [
  { color: "bg-docs", label: "Documentation" },
  { color: "bg-logs", label: "Logs" },
  { color: "bg-incident", label: "Past incidents" },
  { color: "bg-code", label: "Code and commits" },
];

const PIPELINE = [
  { title: "Parse by structure", body: "PDF pages, DOCX headings and Markdown sections are kept, so every passage can be cited to the exact page or section." },
  { title: "Embed and index", body: "Each passage becomes a BGE embedding in Qdrant, tagged with its organization so no query can cross tenants." },
  { title: "Retrieve two ways", body: "Semantic search finds meaning; BM25 finds exact identifiers like PAY_TIMEOUT_504 that embeddings miss." },
  { title: "Fuse and rerank", body: "Reciprocal Rank Fusion merges both lists, then a cross-encoder reads question and passage together to reorder them." },
  { title: "Answer with citations", body: "The model may only use the retrieved passages, must cite them, and says plainly when they are not enough." },
];

export default function LandingPage() {
  return (
    <>
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-16 pb-12 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
        <div className="space-y-6">
          <h1 className="max-w-xl text-4xl leading-[1.08] font-semibold tracking-[-0.03em] sm:text-5xl">
            Answers your engineers can check.
          </h1>
          <p className="max-w-lg text-[15px] leading-relaxed text-fg-muted">
            NexusAI reads your runbooks, deployment logs, past incidents and repositories, then answers with the evidence attached.
            When the evidence is not there, it says so.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/register" className="rounded-md bg-accent px-4 py-2 text-[14px] font-medium text-accent-fg hover:brightness-110">Create a workspace</Link>
            <Link href="/features" className="rounded-md border border-line px-4 py-2 text-[14px] hover:border-line-strong">How it works</Link>
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-2 pt-2 text-xs text-fg-muted" aria-label="Evidence sources">
            {LEGEND.map((l) => (
              <li key={l.label} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${l.color}`} />{l.label}</li>
            ))}
          </ul>
        </div>
        <div className="relative aspect-square w-full max-w-[560px] justify-self-center">
          <HeroVisual />
        </div>
      </section>

      <section className="border-t border-line bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8">
          <h2 className="mb-2 text-2xl font-semibold tracking-[-0.02em]">How an answer is built</h2>
          <p className="mb-10 max-w-xl text-[14px] text-fg-muted">Five stages run for every question. Each one is measured in the evaluation suite.</p>
          <ol className="grid gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-5">
            {PIPELINE.map((p, i) => (
              <li key={p.title} className="space-y-2 bg-bg p-5">
                <span className="font-mono text-xs text-fg-subtle">{i + 1}</span>
                <h3 className="text-[14px] font-semibold">{p.title}</h3>
                <p className="text-[13px] leading-relaxed text-fg-muted">{p.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-8 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-4">
          <h2 className="text-2xl font-semibold tracking-[-0.02em]">Facts and guesses, kept apart</h2>
          <p className="text-[14px] leading-relaxed text-fg-muted">
            The investigation agent reads the logs, searches your runbooks and past incidents, and checks recent commits. Its report
            separates what the evidence states from what might explain it.
          </p>
          <p className="text-[14px] leading-relaxed text-fg-muted">
            A claim without evidence cannot be labelled a fact; the code moves it to hypotheses. Creating a GitHub issue waits for a
            person to approve it.
          </p>
        </div>
        <figure className="rounded-lg border border-line bg-surface p-5 text-[13px]" aria-label="Example investigation report">
          <figcaption className="mb-4 text-xs text-fg-subtle">Example report for “Checkout returns 503 after deploy”</figcaption>
          <p className="mb-2 font-semibold">Verified facts</p>
          <ul className="mb-5 space-y-2">
            <li className="flex justify-between gap-4 border-l-2 border-success pl-3">The log shows 214 QueuePool timeout errors in 6 minutes. <EvidenceChip id="L2" /></li>
            <li className="flex justify-between gap-4 border-l-2 border-success pl-3">Commit 9f2c1e reduced DB_POOL_SIZE from 30 to 10. <EvidenceChip id="G1" /></li>
          </ul>
          <p className="mb-2 font-semibold">Hypotheses</p>
          <ul className="mb-5 space-y-2">
            <li className="flex justify-between gap-4 border-l-2 border-dashed border-warning pl-3">
              <span>The smaller pool cannot absorb peak checkout traffic. <span className="text-fg-subtle">Medium confidence</span></span>
              <span className="flex gap-1"><EvidenceChip id="G1" /><EvidenceChip id="I3" /></span>
            </li>
          </ul>
          <p className="mb-2 font-semibold">Recommended action</p>
          <p className="flex justify-between gap-4">Restore DB_POOL_SIZE to 30 and restart checkout, per the database runbook. <EvidenceChip id="K1" /></p>
        </figure>
      </section>

      <section className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-14 sm:flex-row sm:items-center sm:px-8">
          <div className="flex-1 space-y-1">
            <h2 className="text-xl font-semibold tracking-[-0.02em]">Bring your documentation. Ask the first question in minutes.</h2>
            <p className="text-[13px] text-fg-muted">Upload a runbook, paste a failing deploy log, or connect a repository.</p>
          </div>
          <Link href="/register" className="self-start rounded-md bg-accent px-4 py-2 text-[14px] font-medium text-accent-fg hover:brightness-110 sm:self-auto">Create a workspace</Link>
        </div>
      </section>
    </>
  );
}
