# NexusAI

**Enterprise knowledge and incident intelligence copilot.** NexusAI lets engineering teams upload their
documentation, ask questions with cited answers, investigate incidents with an evidence-backed agent, connect
GitHub repositories, and use all of it from MCP clients such as Claude Desktop.

Every answer shows where it came from. When the evidence is not there, NexusAI says so.

![NexusAI landing page](docs/screenshots/landing.png)

## Features

| Area | What it does |
| --- | --- |
| Knowledge base | Upload PDF, DOCX, Markdown and TXT. Structure-aware parsing, chunking, BGE embeddings, Qdrant indexing, processing status and errors per document. |
| Hybrid RAG | Semantic search (Qdrant) + BM25 keyword search, fused with Reciprocal Rank Fusion, reranked by a cross-encoder, answered by Gemini with enforced `[S1]` citations. |
| AI assistant | Streaming chat (SSE), conversation history, rename/delete, follow-up query rewriting, citation chips linked to sources, feedback. |
| Incident intelligence | Deterministic log parsing (errors, exceptions, status codes, stack frames), categorization, similar-incident search, resolution tracking. |
| Agentic investigation | LangGraph workflow: plan, search docs, search incidents, read commits, evaluate evidence, report. Facts without evidence are demoted to hypotheses in code. External actions wait for human approval (checkpointed interrupt). |
| GitHub intelligence | Encrypted fine-grained token, repositories, file browser, commits with diffs, issues, code search, LLM repository analysis, docs import into the knowledge base. |
| MCP server | 8 tools, 2 resources, 2 prompts over STDIO and Streamable HTTP, scoped API tokens, two-step confirmation for issue creation. |
| Evaluation & monitoring | Golden-dataset runs comparing dense / BM25 / hybrid / hybrid+rerank (precision@k, recall@k, MRR, hit rate) and optional LLM-judged faithfulness, relevance and citation correctness. Latency, tokens, estimated cost, tool executions, feedback. |
| Sign-up protection | The account is created only after a 6-digit code emailed to the address is entered, so nobody can sign up with an address they don't own. Temporary-email domains are rejected, Cloudflare Turnstile stops bots, and sign-ups are limited per IP per hour. |
| Sign-in and recovery | Password sign-in, one-time 6-digit codes by email (passwordless), and password reset links. Codes and links are stored only as hashes, expire, work once and are rate-limited; a reset signs the account out on every device. |
| Owner analytics | An Insights page only the platform owner can open: unique, new and returning visitors, visits, devices, operating systems (iPhone, iPad, Android, Windows, Mac...), browsers, countries, referrers, top pages, sign-up funnel, product use and health. Cookie-free; no raw IP is stored. See [docs/ANALYTICS.md](docs/ANALYTICS.md). |
| Security | Argon2id passwords, httpOnly SameSite session cookie, RBAC (owner/admin/member/viewer), tenant isolation on every SQL and vector query, prompt-injection-aware prompts, per-user and per-organization rate limits with `Retry-After`, request size limits, spoof-resistant client IPs, CSP and security headers, upload validation by file signature, audit log. |

## Technology

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS 4, Radix primitives, Motion, React Three Fiber + Drei, Recharts, React Hook Form, Zod
- **Backend:** Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, PostgreSQL
- **AI:** Gemini (`google-genai`), BGE embeddings via FastEmbed (ONNX) or Sentence Transformers, Qdrant, BM25, RRF, cross-encoder reranking, LangGraph with PostgreSQL checkpoints, optional Langfuse
- **MCP:** official Python MCP SDK 2.x (`MCPServer`), STDIO and Streamable HTTP
- **Infrastructure:** Docker Compose, Cloudflare Workers (OpenNext), Render, Neon, Qdrant Cloud, Brevo (email)

Why FastEmbed instead of Sentence Transformers by default, and why LangChain is not a dependency, is explained
in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#technology-decisions).

## Architecture in one picture

```mermaid
flowchart LR
  B[Browser] -->|same origin| F[Next.js]
  F -->|/api/v1 proxy| A[FastAPI]
  C[MCP clients] --> M[MCP server] -->|API token| A
  A --> P[(PostgreSQL)]
  A --> Q[(Qdrant)]
  A --> S[(Files: disk or R2)]
  A --> G[Gemini]
  A --> H[GitHub API]
```

Details: [ARCHITECTURE](docs/ARCHITECTURE.md), [PROJECT_FLOW](docs/PROJECT_FLOW.md), [RAG_PIPELINE](docs/RAG_PIPELINE.md),
[AGENT_WORKFLOW](docs/AGENT_WORKFLOW.md), [MCP_GUIDE](docs/MCP_GUIDE.md), [DATABASE_SCHEMA](docs/DATABASE_SCHEMA.md),
[API_DOCUMENTATION](docs/API_DOCUMENTATION.md).

## Repository layout

```
nexusai/
├── backend/            FastAPI app, Alembic migrations, pytest suite
│   ├── app/
│   │   ├── api/        routes (thin) and auth dependencies
│   │   ├── services/   business logic (thick)
│   │   ├── ingestion/  parsing, cleaning, chunking, pipeline
│   │   ├── rag/        embeddings, Qdrant, BM25, RRF, rerank, retriever, prompts
│   │   ├── agents/     LangGraph investigation graph and runner
│   │   ├── incidents/  deterministic log parser
│   │   ├── integrations/ GitHub client, object storage
│   │   ├── llm/        Gemini client, usage tracking
│   │   └── models/     SQLAlchemy models
│   └── alembic/
├── frontend/           Next.js app (src/app, src/components, src/lib)
├── mcp-server/         standalone MCP server (calls the backend with an API token)
├── evaluation/         sample documents, golden dataset, seed/eval/RAGAS-export scripts
├── infrastructure/     Render blueprint
├── scripts/            Windows PowerShell setup, start and test scripts
├── docs/               all documentation
└── docker-compose.yml
```

## Prerequisites

Windows 10/11 (macOS and Linux work the same way), with:
Git, Node.js 22 LTS or newer, [uv](https://docs.astral.sh/uv/) (installs Python 3.12 for you), Docker Desktop with WSL 2,
and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). GitHub is optional.

## Quick start (Windows PowerShell)

```powershell
cd C:\dev\nexusai
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1   # env files with fresh secrets, deps, databases, migrations
notepad backend\.env                                           # set GEMINI_API_KEY
```

Then in two terminals:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-backend.ps1
powershell -ExecutionPolicy Bypass -File scripts\start-frontend.ps1
```

| What | URL |
| --- | --- |
| Web app | http://localhost:3000 |
| Backend API | http://localhost:8000 |
| Interactive API docs (Swagger) | http://localhost:8000/docs |
| ReDoc | http://localhost:8000/redoc |
| Health / readiness | http://localhost:8000/health, http://localhost:8000/health/ready |
| MCP (optional) | http://127.0.0.1:8765/mcp |
| Qdrant dashboard | http://localhost:6333/dashboard |

Register at http://localhost:3000/register, then load sample content:

```powershell
uv run --project backend python evaluation\scripts\seed_demo.py --email you@example.com --password "YourPassword1"
```

The first document upload downloads the embedding and reranker models (about 200 MB) from Hugging Face.
Step-by-step instructions, including manual setup without the script: [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md).

## Environment configuration

| File | Used by | Template |
| --- | --- | --- |
| `backend/.env` | backend (local dev) | `backend/.env.example` |
| `frontend/.env.local` | Next.js | `frontend/.env.example` (only `BACKEND_URL`) |
| `mcp-server/.env` | MCP server | `mcp-server/.env.example` |
| `.env` | `docker compose` | `.env.example` |

No secret is ever exposed to the browser: the frontend has no `NEXT_PUBLIC_` variables. External credentials you
must provide are listed in [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md#external-credentials).

## Docker

```powershell
copy .env.example .env      # then set GEMINI_API_KEY, JWT_SECRET, ENCRYPTION_KEY
docker compose up -d --build
docker compose --profile mcp up -d --build   # also the MCP server (needs NEXUS_API_TOKEN in .env)
```

The backend container runs `alembic upgrade head` on start and bakes the embedding models into the image.

## Testing

```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-all.ps1
```

| Suite | Command | Count |
| --- | --- | --- |
| Backend (auth, sign-up verification, Turnstile, password reset, sign-in codes, tenancy, ingestion, retrieval, chat/SSE, incidents, agent + approval, GitHub, evaluation, analytics, migrations, abuse protection) | `cd backend; uv run pytest` | 120 tests |
| Same suite on real PostgreSQL | set `TEST_DATABASE_URL`, then `uv run pytest` | 120 tests |
| MCP server (all tools, resources, prompts, validation) | `cd mcp-server; uv run pytest` | 9 tests |
| Frontend (components, SSE parser, schemas, session handling, analytics classification) | `cd frontend; npm test` | 18 tests |
| Frontend types / lint / build | `npm run typecheck`, `npm run lint`, `npm run build` | |

The backend suite runs offline: in-memory Qdrant, a hash embedder, a scripted fake LLM and a mocked GitHub API.
Retrieval quality with the real models is measured with the evaluation suite, not unit tests.

## Retrieval evaluation results

Measured on 25 December 2026 with the real models (BGE-small embeddings, MiniLM cross-encoder) against
the 10-question set in `evaluation/datasets/hard.jsonl`. The knowledge base was the 5 documents in `evaluation/sample_docs`
(about 23 chunks; `seed_demo.py` uploads them), with top k = 3.

| Method | Recall@3 | MRR | Precision@3 | Hit rate |
| --- | --- | --- | --- | --- |
| Semantic (dense) | 0.95 | 0.93 | 0.47 | 1.00 |
| BM25 (sparse) | 0.95 | 0.90 | 0.50 | 1.00 |
| Hybrid (RRF) | 0.95 | **1.00** | 0.50 | 1.00 |
| Hybrid + rerank | 0.95 | **1.00** | 0.50 | 1.00 |

What it shows:

- Hybrid search put the right passage first on every question (MRR 1.00). Semantic and BM25 each
  ranked it lower on different questions, and fusing them fixed both.
- Semantic search missed the postmortem for an error-code question (`PAY_TIMEOUT_504`); exact identifiers
  are a known weakness of embeddings, which BM25 covers.
- BM25 and both hybrid methods found only one of the two expected documents for a reworded question that
  spans the cache and database runbooks; semantic search found both.
- The differences come down to one or two questions out of ten on a small corpus, so they show the
  behaviour of each method, not a statistically significant ranking.

Answer quality on the same run, with answers generated from the Hybrid + rerank passages by
`gemini-3.5-flash-lite` and scored by the same model acting as a judge (all 10 of 10 questions scored):

| Faithfulness | Answer relevance | Citation correctness |
| --- | --- | --- |
| 100% | 95% | 100% |

- **Faithfulness**: share of the answer's factual claims that the judge found supported by the passages.
- **Answer relevance**: how fully the answer addresses the question (judge score, 0 to 1).
- **Citation correctness**: share of cited passages that come from an expected document and contain the
  expected phrase where one is given (computed in code, not judged).

Caveats: a model judging its own family's answers tends to be lenient, and ten questions is a small sample.
Citation correctness is the most objective of the three because it is computed, not judged.

Reproduce with the **New evaluation** dialog on the Evaluation page, or
`uv run --project backend python evaluation\scripts\run_eval.py --email ... --password ... --dataset evaluation\datasets\hard.jsonl --top-k 3`.

## Deployment

Free, with no card: frontend on Cloudflare Workers (`*.workers.dev`), backend on Render's free plan (Docker),
PostgreSQL on Neon, vectors on Qdrant Cloud, email through Brevo. A cron trigger in the Worker pings the backend every
10 minutes so the free instance doesn't sleep. Step-by-step setup, limits and costs are in
[docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md).

## Screenshots

![Landing page](docs/screenshots/landing.png)

| Dark theme | Light theme |
| --- | --- |
| ![Sign in, dark](docs/screenshots/login-dark.png) | ![Sign in, light](docs/screenshots/login-light.png) |

`docs/screenshots/` holds images for this README. To add your own:

1. Run the app, seed the sample data, ask a few questions and run an investigation.
2. Capture at 1440×900 (Windows: `Win + Shift + S`) and save as PNG in `docs/screenshots/`, for example
   `assistant.png`, `incident-report.png`, `evaluation.png`.
3. Reference them here: `![Incident report](docs/screenshots/incident-report.png)`.

Use screenshots of answers produced with your real Gemini key, not placeholders.

## Troubleshooting

Common problems (Docker not running, port conflicts, model download blocked, `llm_not_configured`, CORS, cookies on
deployment) are covered in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Known limitations

See [docs/ARCHITECTURE.md#known-limitations](docs/ARCHITECTURE.md#known-limitations). In short: no email invitations
yet, no OCR for scanned PDFs, BM25 is computed in-process (fine for thousands of chunks per
organization, not millions), rate limiting is per process, GitHub uses a personal access token rather than a GitHub App.

## Interview preparation

[docs/INTERVIEW_PREPARATION.md](docs/INTERVIEW_PREPARATION.md) has a 2-minute pitch, a 5-minute technical walkthrough
and question banks for RAG, vector search, MCP, LangGraph, security and evaluation.
