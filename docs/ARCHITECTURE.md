# Architecture

NexusAI is a **modular monolith**: one FastAPI backend owns all business logic and data access, a Next.js
frontend renders the UI, and a small standalone MCP server adapts the backend API for MCP clients. There are no
microservices; the modules inside the backend are separated by package, not by network.

## System overview

```mermaid
flowchart TB
  subgraph Clients
    BR[Browser]
    MC[MCP clients<br/>Claude Desktop, IDEs]
  end
  subgraph Frontend["Next.js (Vercel)"]
    UI[App Router pages<br/>client components]
    RW["/api/v1/* rewrite proxy"]
  end
  subgraph Backend["FastAPI (Render)"]
    API[Routes<br/>auth dependencies]
    SVC[Services]
    ING[Ingestion pipeline]
    RAG[Retriever<br/>dense + BM25 + RRF + rerank]
    AG[LangGraph agent]
    LLM[LLM client + usage tracking]
  end
  MCP[MCP server<br/>STDIO / Streamable HTTP]
  PG[(PostgreSQL<br/>Neon)]
  QD[(Qdrant<br/>Qdrant Cloud)]
  OS[(Object storage<br/>disk / R2)]
  GM[Gemini API]
  GH[GitHub REST API]

  BR --> UI
  UI --> RW --> API
  MC --> MCP -->|Bearer API token| API
  API --> SVC
  SVC --> ING & RAG & AG
  ING --> OS & QD & PG
  RAG --> QD & PG
  AG --> RAG & LLM & GH
  SVC --> LLM --> GM
  SVC --> PG & GH
  AG -.checkpoints.-> PG
```

**The one rule that makes the security model work:** only the backend talks to databases, the LLM and GitHub.
The browser and MCP clients never hold a provider key, never query Qdrant, and never decide which organization's
data they see.

## Component communication

| From | To | Protocol | Authentication |
| --- | --- | --- | --- |
| Browser | Next.js | HTTPS | session cookie (httpOnly, SameSite=Lax) |
| Next.js | FastAPI | HTTP rewrite of `/api/v1/*` (server side) | cookie forwarded unchanged |
| MCP client | MCP server | STDIO or Streamable HTTP (`/mcp`) | optional shared bearer secret (`MCP_SERVER_TOKEN`) for HTTP |
| MCP server | FastAPI | HTTPS JSON | `Authorization: Bearer nxs_…` API token |
| FastAPI | PostgreSQL | psycopg 3 | connection string |
| FastAPI | Qdrant | HTTP (qdrant-client) | API key (Qdrant Cloud) |
| FastAPI | Gemini | HTTPS (google-genai) | `GEMINI_API_KEY` |
| FastAPI | GitHub | HTTPS REST | per-organization fine-grained token, encrypted at rest |
| FastAPI | R2/S3 | S3 API (boto3) | access key pair |

Because the browser only talks to the Next.js origin, the session cookie is first-party, CORS is not needed in
production, and the backend URL never appears in client code.

## Frontend architecture

- **Routing:** App Router with three route groups: `(marketing)` (landing, features), `(auth)` (login, register)
  and `(app)` (the authenticated shell). `src/proxy.ts` (Next 16's replacement for `middleware.ts`) redirects
  visitors without a session cookie away from app routes. It is a UX guard only; authorization happens in the API.
- **Data fetching:** client components call the typed `api` wrapper (`src/lib/api.ts`). `useApi()` adds loading,
  error, reload and conditional polling (document processing, agent runs) without a global state library.
- **Session:** `(app)/layout.tsx` loads `/auth/session` once and provides it through `SessionProvider`; `can(role)`
  hides actions a role cannot perform (the API enforces the same rule).
- **Streaming:** the assistant reads Server-Sent Events from `fetch()` with an incremental parser (`readSse`).
- **Design system ("Obsidian & Frost"):** semantic CSS variables in `globals.css` exposed to Tailwind 4 via
  `@theme`, with a dark theme (obsidian glass) and a light theme (porcelain frost); components never hardcode
  colors, so both themes keep their contrast. Utilities: `glass` (translucent card, no blur, cheap in lists),
  `glass-blur` (backdrop blur, reserved for the nav bars, sidebar, drawers and dialogs), `edge-glow` (luminous top
  edge) and `gradient-ring` (a 1px gradient border painted with `mask-composite`). The ambient mesh and grid are
  one fixed, static layer. Four provenance colors (docs, logs, incidents, code) plus `ai` identify evidence sources
  everywhere: hero, citation chips, evidence ids, retrieval ranks, charts.
- **Responsive shell:** the sidebar is a floating glass panel on desktop and a slide-over drawer below `lg`. The
  assistant's history and sources columns become drawers on small screens; a citation chip opens the sources
  drawer at the cited passage. Data tables turn into stacked cards below 640 px (`.rtable`), so no page scrolls
  sideways. Selects are a styled Radix menu with the native select's API (`Select` in `ui/form.tsx`). Mobile
  controls meet the 44 px touch-target guideline.
- **3D and canvas:** `knowledge-network.tsx` (React Three Fiber, Drei `PerformanceMonitor`/`AdaptiveDpr`) draws the
  orbital graph that fills the landing hero background (`landing-backdrop.tsx`): slightly blurred, following the
  pointer through window events (the layer itself ignores clicks), fading out with a scroll-linked opacity as the
  next section rises and back in on the way up; when fully faded its render loop stops; `spiral-galaxy.tsx` draws the sign-in backdrop on a 2D canvas (static layers cached
  offscreen, stars drawn with `fillRect`, glow sprites pre-rendered, DPR capped at 1.5, fewer particles on
  phones). Both load with `next/dynamic` after the page renders, so they add nothing to first paint, and both
  stop animating under `prefers-reduced-motion`. Measured on a 2-core VM without a GPU: the galaxy holds 60 fps.
- **Motion:** page transitions, dialogs, toasts, the active-nav indicator and tab underline (`layoutId`), and
  chat message entry. `MotionConfig reducedMotion="user"` disables them for users who ask.

## Backend architecture

```
app/
  api/deps.py        AuthContext from cookie or API token; require_role(); tenant comes from here only
  api/routes/*.py    thin HTTP layer: validate, call a service, shape the response
  services/*.py      business logic: identity, knowledge, chat, incidents, github, evaluation, audit, tooling
  ingestion/         parsers (PDF/DOCX/MD/TXT), cleaning, chunking, background pipeline
  rag/               embeddings, vector store, BM25, RRF, reranker, retriever, prompts
  agents/            LangGraph graph (investigation.py) and runner (persistence, checkpoints, approval)
  incidents/         deterministic log parser
  integrations/      GitHub client, object storage
  llm/               provider client, JSON parsing, usage and cost recording, optional Langfuse export
  models/            SQLAlchemy models (portable types: UUID, JSON/JSONB)
  core/              settings, errors, security, crypto, logging, rate limiter
```

- **Thin routes, thick services**: the same service functions serve the HTTP API, the agent and the tests.
- **Abuse protection** (`core/middleware.py`, `core/rate_limit.py`):
  - A request guard rejects bodies over the limit with 413 before parsing (Content-Length and streamed bytes are
    both checked; uploads up to `MAX_UPLOAD_MB`, JSON up to `MAX_JSON_BODY_KB`) and applies a per-IP ceiling to
    every `/api` request.
  - Expensive endpoints are limited per user **and** per organization: chat, upload and reprocess, retrieval
    search, incident investigation, evaluation runs (per hour), GitHub analysis/sync, and reindex (per hour). A 429
    carries a `Retry-After` header with the real seconds until a slot frees up.
  - The client IP honors `X-Forwarded-For` only when the direct peer is a private or loopback address (our own
    proxy), and then takes the right-most public hop, so a forged header cannot dodge per-IP limits.
  - Behind the Cloudflare Worker, the backend only sees Cloudflare's address. The Worker therefore forwards the
    visitor's IP and country in `X-Nexus-Client-IP` / `X-Nexus-Country` together with `PROXY_SHARED_SECRET`; the
    backend uses them only when the secret matches (constant-time comparison), and the Worker strips any copies a
    visitor sends.
  - Security headers on every response (nosniff, frame denial, referrer policy, a deny-all CSP on JSON, HSTS in
    production). The frontend sends its own CSP from `next.config.ts`. `/docs` and `/openapi.json` are disabled
    in production.
- **Sign-in and recovery** (`routes/auth.py`, `services/auth_codes.py`, `services/email.py`):
  - Password reset links carry a random 256-bit token in the URL fragment (`#token=`), which browsers never send to
    servers or in `Referer`. Only its SHA-256 hash is stored; it expires after 30 minutes and works once.
  - Email sign-in codes are 6 digits, stored as an HMAC (keyed by `JWT_SECRET`, bound to the row id), valid for
    10 minutes, cancelled after 5 wrong tries. Issuing a new link or code cancels the previous unused ones.
  - The request endpoints always answer 202 with the same text and send the email in a background task, so neither
    the answer nor its timing reveals whether an address has an account. Limits apply per IP and per address.
  - Sessions are stateless JWTs, so a reset sets `users.sessions_valid_after`; cookies issued before it (compared
    in milliseconds via the `iatms` claim) are rejected, which signs the account out everywhere.
  - Email goes through Brevo's or Resend's HTTPS API (free hosts block SMTP ports). The `console` provider prints
    emails in development and is disabled in production, where the endpoints answer 503 until a provider is set.
- **Sign-up protection** (`routes/auth.py`, `services/auth_codes.py`, `services/signup_guard.py`):
  - With an email provider, `POST /auth/register` stores a `pending_signups` row and emails a 6-digit code; the
    user and organization are created only by `/auth/register/verify`. Nothing exists before that, so signing up
    with someone else's address gives no access and cannot block the owner (a new sign-up replaces the pending one).
  - Addresses at ~12,700 known temporary-email domains (`app/data/disposable_domains.txt`, CC0 list, parent
    domains matched too) are rejected.
  - Cloudflare Turnstile: the public site key comes from `GET /auth/options`, the token is checked with Siteverify
    on the server, and an unreachable Siteverify refuses the sign-up (fails closed). Off when no keys are set.
  - Sign-ups are limited per IP per minute and per hour (10, because a campus Wi-Fi shares one IP), and code
    emails per address per hour.
- **Owner analytics** (`routes/analytics.py`, `services/analytics.py`, `frontend/src/lib/analytics.ts`): a
  cookie-free page-view collector and an Insights API that answers 404 to anyone not in `OWNER_EMAILS`. Details in
  [ANALYTICS.md](ANALYTICS.md).
- **Errors** always have the shape `{"error": {"code", "message", "details"}}`; unhandled exceptions are logged
  with a stack trace and returned as a generic `internal_error`.
- **Background work** (document ingestion, agent runs, evaluation runs) uses FastAPI `BackgroundTasks`. It runs after
  the response in the same process, which is simple and adequate for one instance. A queue (Redis + a worker) is the
  upgrade path when you scale horizontally.
- **Provider seams**: `get_embedder()`, `get_reranker()`, `get_vector_store()`, `get_llm()` and the storage factory
  are single functions with test hooks, so tests run offline and providers can be swapped by configuration.

## AI architecture

```mermaid
flowchart LR
  subgraph Ingest
    F[File] --> PA[Parse with page/section] --> CL[Clean] --> CH[Chunk 1200/200] --> EM[Embed BGE] --> QI[(Qdrant)]
    CH --> PGc[(chunks in PostgreSQL)]
  end
  subgraph Answer
    Q[Question] --> RW[Rewrite follow-up] --> D[Dense search] & S[BM25]
    D & S --> RRF[RRF fusion] --> RR[Cross-encoder rerank] --> CTX[Context with S1..Sn] --> GEN[Gemini] --> CIT[Validate citations]
  end
```

Full explanation, parameters and trade-offs: [RAG_PIPELINE.md](RAG_PIPELINE.md). Agent design:
[AGENT_WORKFLOW.md](AGENT_WORKFLOW.md).

## Database architecture

PostgreSQL is the **source of truth**: users, organizations, documents, chunk text, conversations, incidents, agent
runs, tool executions, LLM usage, evaluations and audit logs. Every tenant-owned table has `organization_id` with a
foreign key to `organizations` and `ON DELETE CASCADE`, so deleting an organization deletes all its data.
Schema and ER diagram: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

## Qdrant architecture

One collection (`nexus_chunks`, 384-dimension cosine) holds both document chunks (`source_type=document`) and
incident summaries (`source_type=incident`). Every point carries `org_id` in its payload, with keyword payload
indexes on `org_id`, `source_type` and `document_id`. `VectorStore.search()` always adds an `org_id` filter and
additionally drops any hit whose payload `org_id` differs (defense in depth). Point ids equal PostgreSQL ids, so
vectors can be deleted by document and rebuilt from PostgreSQL at any time (`POST /documents/reindex`).

Why one shared collection instead of one per tenant: Qdrant recommends payload-based multitenancy for many small
tenants; a collection per tenant multiplies memory overhead. The filter-on-every-query rule is enforced in one class.

## MCP architecture

The MCP server is a separate process with no database access. It translates MCP tool calls into backend API calls
authenticated with a user's API token. The backend resolves that token to one user in one organization, so tool
arguments never contain an organization or user id and a model cannot widen its own access. See [MCP_GUIDE.md](MCP_GUIDE.md).

## LangGraph workflow

`parse_logs → plan → search_knowledge → search_incidents → [github_context] → evaluate → [await_approval →
execute_actions] → finalize`, with conditional edges and a PostgreSQL checkpointer. See [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md).

## External integrations

| Service | Purpose | Failure behaviour |
| --- | --- | --- |
| Gemini | answers, query rewriting, agent reasoning, repository analysis, eval judge | `503 llm_not_configured` or `llm_error`; agent falls back to an evidence-only report |
| Hugging Face (first run only) | download BGE and reranker weights | ingestion fails with a clear status until models are available; Docker image pre-downloads them |
| GitHub | repositories, files, commits, issues, code search | explicit `github_not_connected`, `github_auth_failed`, `github_rate_limited` errors |
| Qdrant | vector search | `503 qdrant_unavailable`; readiness probe reports degraded |
| R2 / S3 | original files | upload fails; local disk in development |
| Langfuse (optional) | mirror of LLM usage metadata | silently skipped when not configured |

## Data flow summary

1. **Upload:** browser → Next.js → FastAPI validates (extension + magic bytes + size), stores the file, inserts a
   `documents` row (`queued`), returns 202; background task parses, chunks, embeds, upserts, marks `ready`.
2. **Question:** SSE stream: `start` → `sources` → many `token` → `done`. Messages and retrieval diagnostics are stored.
3. **Investigation:** `POST /incidents/{id}/investigate` creates an `agent_runs` row and runs the graph in the
   background; the UI polls the run; approval resumes the checkpointed graph.
4. **MCP:** client → MCP server → backend with API token → same services → tool execution logged.

## Technology decisions

| Decision | Why | Alternative |
| --- | --- | --- |
| FastEmbed (ONNX) for BGE by default | No PyTorch (multi-GB), fits a 512 MB container, same BGE weights | Sentence Transformers (`EMBEDDING_PROVIDER=sentence-transformers`, optional extra) |
| BGE-small-en-v1.5, 384 dims | Strong retrieval quality for its size, CPU-friendly | bge-base (768 dims, better, ~3× slower) |
| Hand-written RAG pipeline, no LangChain | Every step is visible, testable and explainable; fewer abstractions to debug | LangChain retrievers and chains |
| LangGraph for the agent | Explicit state, conditional edges, checkpointing and `interrupt()` for human approval | A hand-rolled loop; multi-agent frameworks (unnecessary here) |
| In-process BM25 over PostgreSQL chunks | Transparent, exact, no extra service | Qdrant sparse vectors, PostgreSQL full-text search (recommended at scale) |
| JWT in httpOnly cookie, proxied through Next.js | Not readable by JavaScript (XSS), first-party cookie, no CORS in production | Bearer tokens in localStorage (exposed to XSS) |
| One Qdrant collection with `org_id` payload filter | Recommended multitenancy pattern, simple operations | Collection per tenant |
| Fine-grained GitHub PAT per organization | Least privilege without registering an app; easy to demo | GitHub App (best for production: per-installation tokens, webhooks) |
| `BackgroundTasks` | Zero infrastructure | Celery / RQ / Arq with Redis |
| RAGAS kept outside the backend | It pulls LangChain and its own LLM config; built-in metrics cover retrieval | Run RAGAS on the exported dataset (`evaluation/scripts/export_ragas.py`) |

## Known limitations

- No email invitations yet: members must register before an admin adds them (password reset and sign-in codes are
  emailed).
- On free hosting the Brevo sender is a Gmail address, which some inboxes treat as less trustworthy; a domain of your
  own with SPF/DKIM fixes deliverability.
- No OCR: scanned PDFs fail with a clear error.
- BM25 index lives in process memory per organization and is rebuilt when chunks change; fine up to tens of thousands
  of chunks per organization.
- Rate limiting and the BM25 cache are per process; run one backend process or move them to Redis.
- The frontend CSP allows `'unsafe-inline'` scripts because Next.js injects inline bootstrap scripts; removing it
  needs per-request nonces, which makes every page dynamically rendered.
- Background tasks run inside the web process; a restart during ingestion leaves a document in `processing`
  (use Reprocess). Agent runs waiting for approval survive restarts on PostgreSQL thanks to the checkpointer.
- GitHub code search only covers default branches and has its own rate limit.
- The LLM-as-judge evaluation metrics depend on the judge model and should be read as relative, not absolute.
- `docker-compose.yml` uses `qdrant/qdrant:latest`, because a specific server tag could not be verified when the project
  was built; pin the version you pull for reproducible environments.
