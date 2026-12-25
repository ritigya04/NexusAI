import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Features" };

const FEATURES = [
  {
    id: "assistant",
    title: "Knowledge assistant",
    color: "bg-docs",
    lead: "Ask questions in plain language and get answers that cite the page or section they came from.",
    points: [
      "Streaming answers with inline citation chips that open the source passage",
      "Follow-up questions are rewritten into standalone searches using the conversation",
      "If retrieval finds nothing relevant, the assistant says so instead of guessing",
      "Rate answers to build a feedback signal for evaluation",
    ],
  },
  {
    id: "knowledge",
    title: "Knowledge base",
    color: "bg-docs",
    lead: "PDF, DOCX, Markdown and text files are parsed, chunked by structure, embedded and indexed.",
    points: [
      "Processing status and errors are visible per document, with every indexed passage inspectable",
      "Hybrid retrieval: BGE embeddings in Qdrant plus BM25 keyword search, fused with Reciprocal Rank Fusion",
      "Cross-encoder reranking of the top candidates",
      "A retrieval test bench that shows semantic rank, BM25 rank and rerank score for every hit",
    ],
  },
  {
    id: "incidents",
    title: "Incident intelligence",
    color: "bg-incident",
    lead: "Paste the logs from a failing deploy. NexusAI extracts the errors and investigates with evidence.",
    points: [
      "Deterministic log parsing: error signatures, exception types, status codes, stack frames, timestamps",
      "Similar past incidents and their resolutions, found by meaning rather than keywords",
      "Reports that separate verified facts, hypotheses with confidence, and recommended actions",
      "Every claim links to the log line, runbook passage, incident or commit behind it",
    ],
  },
  {
    id: "agent",
    title: "Agentic investigation",
    color: "bg-logs",
    lead: "A LangGraph workflow plans searches, gathers evidence, evaluates it and drafts the report.",
    points: [
      "Visible step-by-step execution with timings and every tool call logged",
      "Checkpointed state, so a run can pause for approval and resume later",
      "External actions such as creating a GitHub issue need a person's explicit approval",
      "Works without an LLM key in evidence-only mode",
    ],
  },
  {
    id: "github",
    title: "GitHub intelligence",
    color: "bg-code",
    lead: "Connect repositories with a fine-grained, read-only token and browse them next to your incidents.",
    points: [
      "Files, commits with diffs, issues and code search",
      "LLM repository analysis: purpose, stack, structure and documentation gaps",
      "Import README and docs/ Markdown into the knowledge base",
      "Tokens are verified with GitHub and stored encrypted",
    ],
  },
  {
    id: "mcp",
    title: "MCP server",
    color: "bg-accent",
    lead: "Use NexusAI from Claude Desktop, IDEs and other MCP clients.",
    points: [
      "Eight tools: knowledge search, incident search, deployment logs, code search, files, commits, issues, issue creation",
      "Resources for recent incidents and documents, and prompts for guided investigations",
      "STDIO and Streamable HTTP transports",
      "Scoped API tokens: the organization comes from the token, never from model input",
    ],
  },
  {
    id: "evaluation",
    title: "Evaluation and monitoring",
    color: "bg-fg-muted",
    lead: "Measure retrieval and answers instead of trusting that they look right.",
    points: [
      "Golden-dataset runs comparing semantic, BM25, hybrid and reranked retrieval on precision, recall and MRR",
      "Optional faithfulness, answer relevance and citation correctness scored by an LLM judge",
      "Latency, token usage, estimated cost, tool executions and user feedback from real traffic",
      "Audit log of security-relevant actions per organization",
    ],
  },
];

export default function FeaturesPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8">
      <div className="mb-12 max-w-2xl space-y-3">
        <h1 className="text-4xl font-semibold tracking-[-0.03em]">What NexusAI does</h1>
        <p className="text-[15px] text-fg-muted">
          One workspace for engineering knowledge and incident response, with tenant isolation, role-based access and evidence on every answer.
        </p>
      </div>
      <nav aria-label="Features" className="mb-12 flex flex-wrap gap-2">
        {FEATURES.map((f) => (
          <a key={f.id} href={`#${f.id}`} className="rounded-md border border-line px-3 py-1 text-[13px] text-fg-muted hover:text-fg">{f.title}</a>
        ))}
      </nav>
      <div className="divide-y divide-line border-y border-line">
        {FEATURES.map((f) => (
          <section key={f.id} id={f.id} className="grid scroll-mt-20 gap-6 py-10 md:grid-cols-[280px_1fr]">
            <div className="space-y-2">
              <span className={`block h-1 w-8 rounded-full ${f.color}`} aria-hidden />
              <h2 className="text-xl font-semibold tracking-[-0.02em]">{f.title}</h2>
              <p className="text-[14px] text-fg-muted">{f.lead}</p>
            </div>
            <ul className="grid gap-x-8 gap-y-3 text-[14px] sm:grid-cols-2">
              {f.points.map((p) => <li key={p} className="border-l border-line pl-3 text-fg-muted">{p}</li>)}
            </ul>
          </section>
        ))}
      </div>
      <div className="mt-12">
        <Link href="/register" className="rounded-md bg-accent px-4 py-2 text-[14px] font-medium text-accent-fg hover:brightness-110">Create a workspace</Link>
      </div>
    </div>
  );
}
