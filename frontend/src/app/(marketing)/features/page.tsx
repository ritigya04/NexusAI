import {
  Activity,
  ArrowDownWideNarrow,
  ArrowLeftRight,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BookMarked,
  Cable,
  CircleHelp,
  CirclePause,
  CornerDownRight,
  FileInput,
  FileSearch,
  FileText,
  FlaskConical,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  History,
  KeyRound,
  Layers,
  Library,
  Link2,
  ListTree,
  LockKeyhole,
  Merge,
  MessagesSquare,
  OctagonAlert,
  Scale,
  ScanSearch,
  ScrollText,
  SquareTerminal,
  TextQuote,
  ThumbsUp,
  UserCheck,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { FeatureNav } from "@/components/marketing/feature-nav";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Features" };

type Point = { icon: LucideIcon; title: string; body: string };
type Feature = { id: string; title: string; tag: string; icon: LucideIcon; tone: string; lead: string; points: Point[] };

const FEATURES: Feature[] = [
  {
    id: "assistant", title: "Knowledge assistant", tag: "Answers", icon: MessagesSquare, tone: "text-docs border-docs/40 bg-docs/10",
    lead: "Ask questions in plain language and get answers that cite the page or section they came from.",
    points: [
      { icon: TextQuote, title: "Streaming answers with citations", body: "Inline citation chips open the exact source passage." },
      { icon: CircleHelp, title: "Says when it does not know", body: "If retrieval finds nothing relevant, the assistant says so instead of guessing." },
      { icon: CornerDownRight, title: "Follow-up rewriting", body: "Follow-up questions become standalone searches using the conversation." },
      { icon: ThumbsUp, title: "Feedback loop", body: "Rate answers to build a feedback signal for evaluation." },
    ],
  },
  {
    id: "knowledge", title: "Knowledge base", tag: "Hybrid search", icon: Library, tone: "text-docs border-docs/40 bg-docs/10",
    lead: "PDF, DOCX, Markdown and text files are parsed, chunked by structure, embedded and indexed.",
    points: [
      { icon: FileSearch, title: "Inspectable processing", body: "Status and errors per document, with every indexed passage visible." },
      { icon: Merge, title: "Hybrid RRF retrieval", body: "BGE embeddings in Qdrant plus BM25 keyword search, fused with Reciprocal Rank Fusion." },
      { icon: ArrowDownWideNarrow, title: "Cross-encoder reranking", body: "A reranker reads question and passage together to reorder the top candidates." },
      { icon: FlaskConical, title: "Retrieval test bench", body: "Semantic rank, BM25 rank and rerank score for every hit." },
    ],
  },
  {
    id: "incidents", title: "Incident intelligence", tag: "Evidence", icon: OctagonAlert, tone: "text-incident border-incident/40 bg-incident/10",
    lead: "Paste the logs from a failing deploy. NexusAI extracts the errors and investigates with evidence.",
    points: [
      { icon: SquareTerminal, title: "Deterministic log parsing", body: "Error signatures, exception types, status codes, stack frames and timestamps." },
      { icon: History, title: "Similar past incidents", body: "Earlier incidents and their resolutions, found by meaning rather than keywords." },
      { icon: Scale, title: "Facts apart from hypotheses", body: "Reports separate verified facts, hypotheses with confidence, and actions." },
      { icon: Link2, title: "Every claim has a source", body: "Each statement links to its log line, runbook passage, incident or commit." },
    ],
  },
  {
    id: "agent", title: "Agentic investigation", tag: "LangGraph", icon: Workflow, tone: "text-logs border-logs/40 bg-logs/10",
    lead: "A LangGraph workflow plans searches, gathers evidence, evaluates it and drafts the report.",
    points: [
      { icon: ListTree, title: "Visible execution", body: "Step-by-step progress with timings and every tool call logged." },
      { icon: CirclePause, title: "Checkpointed state", body: "A run can pause for approval and resume later." },
      { icon: UserCheck, title: "Human approval", body: "External actions such as creating a GitHub issue need explicit approval." },
      { icon: FileText, title: "Evidence-only mode", body: "Works without an LLM key, reporting what the evidence shows." },
    ],
  },
  {
    id: "github", title: "GitHub intelligence", tag: "Code", icon: GitBranch, tone: "text-code border-code/40 bg-code/10",
    lead: "Connect repositories with a fine-grained, read-only token and browse them next to your incidents.",
    points: [
      { icon: GitCommitHorizontal, title: "Files, commits and issues", body: "Browse code, commit diffs and issues, with code search." },
      { icon: ScanSearch, title: "Repository analysis", body: "Purpose, stack, structure and documentation gaps, drafted by the LLM." },
      { icon: FileInput, title: "Docs import", body: "Import README and docs/ Markdown into the knowledge base." },
      { icon: LockKeyhole, title: "Encrypted tokens", body: "Tokens are verified with GitHub and stored encrypted." },
    ],
  },
  {
    id: "mcp", title: "MCP server", tag: "Integrations", icon: Cable, tone: "text-accent border-accent/40 bg-accent/10",
    lead: "Use NexusAI from Claude Desktop, IDEs and other MCP clients.",
    points: [
      { icon: Wrench, title: "Eight tools", body: "Knowledge and incident search, logs, code search, files, commits, issues, issue creation." },
      { icon: BookMarked, title: "Resources and prompts", body: "Recent incidents and documents, and prompts for guided investigations." },
      { icon: ArrowLeftRight, title: "Two transports", body: "STDIO for local clients and Streamable HTTP for remote ones." },
      { icon: KeyRound, title: "Scoped API tokens", body: "The organization comes from the token, never from model input." },
    ],
  },
  {
    id: "evaluation", title: "Evaluation and monitoring", tag: "Measurement", icon: Gauge, tone: "text-ai border-ai/40 bg-ai/10",
    lead: "Measure retrieval and answers instead of trusting that they look right.",
    points: [
      { icon: BarChart3, title: "Retrieval comparison", body: "Semantic, BM25, hybrid and reranked retrieval on precision, recall and MRR." },
      { icon: BadgeCheck, title: "Answer quality", body: "Faithfulness, answer relevance and citation correctness on a golden dataset." },
      { icon: Activity, title: "Live usage", body: "Latency, tokens, estimated cost, tool executions and user feedback." },
      { icon: ScrollText, title: "Audit log", body: "Security-relevant actions recorded per organization." },
    ],
  },
];

export default function FeaturesPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-24 pb-14 sm:px-8 sm:pt-28 sm:pb-16">
      <div className="mx-auto mb-10 max-w-2xl space-y-4 text-center">
        <span className="glass inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs text-fg-muted">
          <Layers className="h-3.5 w-3.5 text-accent" aria-hidden /> Features and capabilities
        </span>
        <h1 className="text-4xl font-semibold tracking-[-0.035em] sm:text-6xl">What NexusAI does</h1>
        <p className="text-base leading-relaxed text-fg-muted">
          One workspace for engineering knowledge and incident response, with tenant isolation, role-based access and evidence on every answer.
        </p>
      </div>
      <FeatureNav items={FEATURES.map(({ id, title }) => ({ id, title }))} />
      <div className="space-y-6">
        {FEATURES.map((f) => (
          <section key={f.id} id={f.id} aria-labelledby={`${f.id}-title`}
            className="glass edge-glow grid scroll-mt-36 gap-6 rounded-2xl p-5 sm:p-7 lg:grid-cols-[minmax(0,300px)_1fr]">
            <div className="space-y-3">
              <span className={cn("inline-flex h-6 items-center rounded-full border px-2.5 text-xs font-medium", f.tone)}>{f.tag}</span>
              <h2 id={`${f.id}-title`} className="flex items-center gap-3 text-2xl font-semibold tracking-[-0.02em]">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2/70 text-fg shadow-edge">
                  <f.icon className="h-5 w-5" strokeWidth={1.6} aria-hidden />
                </span>
                {f.title}
              </h2>
              <p className="text-[15px] leading-relaxed text-fg-muted">{f.lead}</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {f.points.map((p) => (
                <li key={p.title} className="rounded-xl border border-line bg-surface-2/40 p-4 shadow-edge transition-colors hover:border-line-strong">
                  <h3 className="flex items-center gap-2.5 text-sm font-semibold">
                    <p.icon className="h-4 w-4 shrink-0 text-fg-subtle" strokeWidth={1.75} aria-hidden />
                    {p.title}
                  </h3>
                  <p className="mt-1.5 pl-[26px] text-[13px] leading-relaxed text-fg-muted">{p.body}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="mt-12 flex justify-center">
        <Link href="/register" className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-accent-fg shadow-[0_8px_28px_-10px_var(--accent)] transition-shadow hover:shadow-glow">
          Create a workspace <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
