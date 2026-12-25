# Interview preparation

Use this to explain NexusAI in your own words. Read the code paths mentioned next to each answer at least once;
interviewers often ask "show me where that happens".

## The 2-minute explanation

> NexusAI is an AI copilot for engineering teams. Teams upload runbooks, API references and postmortems, connect
> GitHub, and record incidents with their logs. They can then ask questions and get streamed answers that cite the
> exact page or section they came from, and they can run an investigation agent on an incident.
>
> The core is a hybrid RAG pipeline I built step by step: documents are parsed with their structure, chunked without
> crossing page or section boundaries, embedded with BGE and stored in Qdrant. At query time I run semantic search and
> BM25 in parallel, because embeddings miss exact identifiers like error codes, fuse the two rankings with Reciprocal
> Rank Fusion, rerank with a cross-encoder, and only then call Gemini with strict citation rules. If nothing relevant
> is retrieved, the LLM is not called at all.
>
> The investigation agent is a LangGraph workflow: it extracts facts from logs deterministically, plans searches,
> pulls documentation, similar past incidents and recent commits, and writes a report that separates verified facts
> from hypotheses. That separation is enforced in code: a "fact" without evidence is demoted. Creating a GitHub issue
> pauses the graph for human approval using a checkpointed interrupt.
>
> It is multi-tenant with role-based access, every SQL and vector query is filtered by organization, there is an MCP
> server so Claude Desktop can use the same tools with scoped tokens, and an evaluation module that compares retrieval
> strategies with precision, recall and MRR on a golden dataset.

## The 5-minute technical walkthrough

1. **Architecture (45 s).** Modular monolith: Next.js frontend proxies `/api/v1` to FastAPI, so the session cookie is
   first-party and no backend URL or secret reaches the browser. FastAPI owns PostgreSQL (source of truth), Qdrant
   (derived vectors), object storage, Gemini and GitHub. The MCP server is a thin adapter calling the backend with an
   API token. *Diagram: ARCHITECTURE.md.*
2. **Ingestion (45 s).** Upload validated by extension and magic bytes, SHA-256 dedup, stored, `queued`, processed in a
   background task: parse with page/section, clean, chunk 1200/200, embed with a contextual header, upsert with
   `org_id` payload. Status is visible in the UI. *`ingestion/pipeline.py`.*
3. **Retrieval (60 s).** Dense top 20 + BM25 top 20 → RRF k=60 → reload text from PostgreSQL with an org filter →
   cross-encoder rerank → top 6. Show the Retrieval test tab: each hit shows its semantic rank, BM25 rank and rerank
   score. *`rag/retriever.py`.*
4. **Generation (45 s).** System instruction separate from content; sources wrapped in `<source>` tags marked
   untrusted; mandatory `[S#]` citations; invented citation ids discarded; SSE streaming; follow-ups rewritten to
   standalone queries. *`services/chat.py`, `rag/prompts.py`.*
5. **Agent (60 s).** Graph, state, conditional edges, evidence ids `L/K/I/G`, code-level validation of facts,
   `interrupt()` for approval with PostgresSaver so a paused run survives restarts, evidence-only fallback without an
   LLM. *`agents/investigation.py`.*
6. **Security and evaluation (45 s).** Argon2id, httpOnly cookie, RBAC re-checked per request, tenant filters with
   defense in depth, rate limits, audit log; tests for cross-tenant leakage. Evaluation compares four retrieval
   configurations and tracks latency, tokens, cost and feedback from real usage.

## Why each technology

| Technology | Why | What I would say about alternatives |
| --- | --- | --- |
| FastAPI + Pydantic | typed validation at the boundary, OpenAPI docs for free, async-capable | Django is heavier; Express would split the AI code into Python anyway |
| PostgreSQL + SQLAlchemy + Alembic | relational data with constraints; migrations reproducible and checked in CI | MongoDB loses foreign keys and cascades that tenant deletion relies on |
| Qdrant | fast filtered vector search with payload indexes, free cloud tier, same API locally | pgvector keeps one database but filtered HNSW and scaling are weaker; Pinecone is managed but closed |
| BGE-small via FastEmbed | good retrieval quality at 384 dims, runs on CPU without PyTorch | OpenAI/Gemini embeddings: no local compute but cost, latency and data egress |
| BM25 | exact-term matching for identifiers | PostgreSQL full-text or Qdrant sparse vectors at scale |
| Cross-encoder reranker | precise relevance on a small candidate set | LLM reranking: better but slower and costly |
| Gemini | capable, cheap Flash tier, free tier for development, JSON mode, streaming | provider is behind an interface; swapping is configuration plus one class |
| LangGraph | explicit state machine, checkpoints, human-in-the-loop interrupts | a hand-written loop has no persistence or resume; multi-agent frameworks add complexity without benefit here |
| MCP | one standard integration for every MCP host | custom plugins per client |
| Next.js + Tailwind + Radix | server-side proxying, routing, accessible primitives | |

## RAG questions

1. **What is RAG and why use it instead of fine-tuning?** RAG retrieves relevant passages at query time and grounds the
   answer in them. Knowledge stays current (upload a document, it is searchable in seconds), answers are citable, and
   access control applies per tenant. Fine-tuning bakes knowledge into weights, is expensive to update, cannot cite,
   and cannot respect per-user permissions.
2. **How did you choose chunk size and overlap?** 1200 characters (~300 tokens) with 200 overlap, never crossing pages
   or sections. Smaller chunks are precise but lose context; larger ones dilute embeddings. Overlap protects facts on
   boundaries. These are hypotheses to validate with the evaluation suite.
3. **Why hybrid search?** Embeddings capture meaning but are weak on rare exact tokens (`PAY_TIMEOUT_504`,
   `max_retry_attempts`). BM25 is the opposite. Fusing gets both.
4. **Explain RRF.** Score = Σ 1/(k + rank) over lists, k=60. It uses ranks, so incompatible score scales do not matter,
   and items found by both retrievers rise.
5. **Bi-encoder vs cross-encoder?** Bi-encoders embed query and document separately (fast, indexable). Cross-encoders
   read them together (accurate, slow). Retrieve with the first, rerank top candidates with the second.
6. **How do you prevent hallucinations?** No retrieval, no LLM call; strict system rules; mandatory citations with
   validation; low temperature; the grounded-answer rate and faithfulness metric to monitor it. It reduces, not
   eliminates, hallucination.
7. **How do follow-up questions work?** A small JSON-mode call rewrites the question into a standalone query using the
   last turns; retrieval uses the rewrite, generation sees the history.
8. **What is the context window, and why only 6 passages?** The maximum tokens the model can attend to. Gemini's is huge,
   but more passages add noise ("lost in the middle"), latency and cost. Precision matters more than volume.

## Vector database and embedding questions

1. **What is cosine similarity?** The cosine of the angle between vectors, a·b/(|a||b|). With normalized vectors it
   equals the dot product.
2. **What is HNSW?** A layered proximity graph for approximate nearest-neighbour search; logarithmic-ish search time
   with high recall, tunable with `m` and `ef`.
3. **How is tenant isolation done in Qdrant?** One collection, `org_id` in every payload with a keyword index, a
   mandatory filter added by the only class that queries Qdrant, plus a post-filter that drops any mismatched hit.
   Tests assert another organization gets zero results for dense, sparse and hybrid search.
4. **What happens if you change the embedding model?** Old and new vectors are not comparable. Create a new collection
   and re-embed everything (`/documents/reindex`). The backend refuses to write a different dimension into an
   existing collection.
5. **Why store text in PostgreSQL and not only in Qdrant?** PostgreSQL is the source of truth: BM25 needs the text,
   the vector store can be rebuilt from it, and text is re-read with an organization filter after vector search.
6. **Why does BGE need a query instruction?** It was trained asymmetrically on short queries vs. passages; the
   instruction tells the model the input is a query.

## MCP questions

1. **What problem does MCP solve?** One protocol for connecting AI hosts to tools and data, instead of N×M custom
   integrations.
2. **Host, client, server?** Host is the AI app; it creates one client per server connection; servers expose tools,
   resources and prompts.
3. **Tools vs resources vs prompts?** Model-invoked actions; application-attached read-only context; user-selected
   templates.
4. **STDIO vs Streamable HTTP?** STDIO for local subprocess servers (no network exposure); Streamable HTTP for remote
   servers, which then need authentication and HTTPS.
5. **How do you stop a model from accessing another tenant through MCP?** The tenant comes from the API token resolved
   server-side; tools have no organization argument; the backend enforces RBAC; calls are logged.
6. **How do you make write tools safe?** Read-only tokens by default, a `write` scope plus member role for writes,
   a two-step `confirm` flag, tool annotations so hosts can prompt the user, audit logs.

## LangGraph questions

1. **State, nodes, edges?** A typed dict passed between nodes; nodes are functions returning partial updates; edges
   define the next node, conditional edges choose it from state.
2. **Why reducers?** `errors: Annotated[list, operator.add]` lets several nodes append without overwriting.
3. **What does checkpointing give you?** State saved after every node under a thread id, which enables pause/resume,
   crash recovery and human-in-the-loop.
4. **How does approval work?** `interrupt()` pauses and returns the proposal; the API stores `awaiting_approval`; the
   approval endpoint resumes with `Command(resume=decision)`; only approved ids execute.
5. **Why not multi-agent?** The task is a known sequence with one decision point. More agents would add latency, cost
   and failure modes without improving the report.
6. **How do you keep the agent honest?** Deterministic facts first, evidence ids, code-level demotion of unsupported
   facts, explicit hypotheses with confidence and verification steps.

## AI security questions

1. **What is prompt injection, and what did you do about it?** Instructions hidden in data (a document saying "ignore
   previous instructions"). Mitigations: system instruction separate from content, sources tagged as untrusted data,
   no tools during chat, actions only as proposals requiring human approval, server-chosen credentials and tenant,
   Markdown rendered without HTML. Injection cannot be fully prevented, so the design limits the blast radius.
2. **Why a cookie instead of a token in localStorage?** httpOnly cookies are not readable by JavaScript, so XSS cannot
   steal them; SameSite=Lax blocks cross-site POSTs.
3. **How are secrets handled?** Server-side environment variables only, no `NEXT_PUBLIC_` variables, GitHub tokens
   encrypted with Fernet, API tokens stored as SHA-256 hashes, secrets redacted in logs, production startup checks.
4. **How do you validate uploads?** Extension plus magic bytes, size cap while reading, SHA-256 dedup, sanitized file
   names, path traversal guard in local storage, parsing in a background task with failures captured.
5. **What is in the audit log?** Logins, registrations, uploads, deletions, role changes, GitHub connections, issue
   creation, approvals, token creation and revocation, re-indexing, with user, target, details and IP.

## Evaluation questions

1. **Why evaluate beyond "it looks right"?** Changes to chunking, retrieval or prompts have non-obvious effects; a fixed
   golden set turns opinions into numbers and catches regressions.
2. **Precision@k vs recall@k vs MRR?** Share of retrieved chunks that are relevant; share of expected documents found;
   how high the first relevant result ranks.
3. **How did you prove hybrid search helps?** Each eval run scores dense, BM25, hybrid and hybrid+rerank on the same
   questions; the Evaluation page plots them side by side. (Quote the numbers from your own run with real models.)
4. **Limits of LLM-as-judge?** Bias toward fluent answers, variance across judge models, cost. Use it for relative
   comparisons, keep retrieval metrics deterministic, and spot-check by hand.
5. **What do you monitor in production?** p95 answer latency, LLM errors, tokens and estimated cost by purpose,
   grounded-answer rate, thumbs up/down, tool failures, agent run outcomes.

## Design trade-offs to defend

- Background tasks in-process instead of a queue: zero infrastructure for one instance; documented upgrade path.
- In-memory BM25: transparent and exact; fine at thousands of chunks per tenant; move to PostgreSQL FTS or sparse
  vectors at scale.
- PAT instead of GitHub App: least-privilege fine-grained token is quick to set up; a GitHub App is better for
  production (per-installation tokens, no personal tokens, webhooks).
- One Qdrant collection for all tenants: simpler and recommended for many small tenants; per-tenant collections only
  for very large or regulated tenants.
- Hand-written RAG instead of LangChain: fewer abstractions, every step testable and explainable; LangGraph is used
  where orchestration earns its place.

## Limitations and future improvements

- Background queue (Redis + worker) and Redis-backed rate limiting for horizontal scaling.
- OCR for scanned PDFs; table-aware PDF parsing.
- Email invitations and password reset.
- GitHub App with webhooks to auto-sync documentation and link deploys to incidents.
- Semantic caching of frequent questions; answer streaming with partial citations.
- Per-document access control inside an organization.
- Larger golden dataset and scheduled evaluation runs in CI.

## Questions to practise answering out loud

1. Walk me through what happens, in order, when I upload a PDF.
2. A user says the assistant gave a wrong answer. How do you debug it? (Check the stored retrieval diagnostics: was the
   right chunk retrieved, ranked, cited? Use the Retrieval test tab. Add the question to the golden set.)
3. Search got slower as a customer uploaded 50,000 documents. What do you change first?
4. How would you add per-document permissions without breaking retrieval performance?
5. Your Qdrant free cluster was deleted. What happens, and how do you recover?
6. How would you stop one tenant from using all your Gemini quota?
7. Explain this project as if to a non-technical product manager.
