# Project flow: the user journey end to end

This document follows a user from registration to an MCP tool call and names the code that runs at each step.

## 1. Registration

```mermaid
sequenceDiagram
  actor U as User
  participant FE as Next.js /register
  participant API as FastAPI /auth/register
  participant DB as PostgreSQL
  U->>FE: name, email, password, organization name
  FE->>FE: Zod validates (same password policy as backend)
  FE->>API: POST /api/v1/auth/register (proxied)
  API->>API: rate limit by IP, Pydantic validation, password policy
  API->>DB: INSERT users (Argon2id hash), organizations, organization_members(role=owner)
  API->>DB: INSERT audit_logs(user.register)
  API-->>FE: 201 SessionOut + Set-Cookie nexus_session (httpOnly, SameSite=Lax)
  FE->>U: full navigation to /dashboard
```

Code: `app/api/routes/auth.py`, `app/services/identity.py`, `app/core/security.py`. Duplicate emails return
`409 email_taken`.

## 2. Login and session

`POST /auth/login` verifies the Argon2 hash. Unknown emails are checked against a dummy hash so response timing
does not reveal which emails exist, and both cases return the same message. The JWT holds `sub` (user id), `org`
(active organization id), `exp` and `jti`. On every request `get_context()` decodes the cookie, loads the user and
**re-checks membership**, so removing a member takes effect immediately even though their JWT has not expired.

`src/proxy.ts` sends visitors without the cookie to `/login?next=…`. `safeNext()` accepts only relative paths, which
prevents open redirects. A stale cookie leads to a 401; the client calls `/auth/logout` to clear it, then redirects.

## 3. Organization setup

- The registering user owns their first organization.
- `POST /organizations` creates more; `POST /organizations/switch` re-issues the cookie with a different `org`
  after verifying membership.
- Admins add existing users by email with a role (`owner`, `admin`, `member`, `viewer`). The last owner cannot be
  demoted or removed. Only owners grant the owner role.
- Every change is written to `audit_logs`, visible to admins in Settings > Organization.

| Role | Can |
| --- | --- |
| viewer | read everything in the organization, chat, search, create read-only API tokens |
| member | + upload and delete documents, manage incidents, run and approve investigations, track repositories, create issues |
| admin | + manage members, connect GitHub, rebuild the search index, read the audit log |
| owner | + grant the owner role, delete the organization |

## 4. Document upload

```mermaid
sequenceDiagram
  actor U as User
  participant FE as Knowledge page
  participant API as POST /documents
  participant ST as Storage (disk/R2)
  participant DB as PostgreSQL
  participant BG as Background task
  U->>FE: drop file
  FE->>API: multipart upload
  API->>API: role member+, rate limit, read at most MAX_UPLOAD_MB+1 bytes
  API->>API: detect_type(): extension AND magic bytes (%PDF-, PK zip with word/document.xml, no NUL in text)
  API->>DB: duplicate check by SHA-256 within the organization
  API->>ST: put org_id/doc_id/safe_filename
  API->>DB: INSERT documents(status=queued)
  API-->>FE: 202 DocumentOut
  API->>BG: process_document(doc_id)
  FE->>API: poll every 2 s while queued/processing
```

## 5. Document ingestion

`app/ingestion/pipeline.py::process_document`:

1. `status = processing`.
2. Read the stored bytes; `parse()` returns `TextBlock(text, page, section)` items:
   PDF per page (pypdf), DOCX by heading (plus tables), Markdown by heading breadcrumb (`Payments API > Retries`,
   code fences ignored), TXT as one block.
3. `chunk_blocks()` cleans each block (Unicode NFKC, PDF hyphen joins, whitespace) and splits it into ≤1200-character
   chunks with 200 characters of overlap, never crossing a page or section.
4. Old chunks and vectors for the document are deleted (reprocessing replaces a version cleanly).

## 6. Embedding generation

Each chunk is embedded **with a contextual header** (`<document title> > <section>` + text) in batches of 64 with
BGE-small (384 dimensions, normalized). The stored chunk text stays unchanged. Query embeddings use BGE's query
instruction, because BGE is trained asymmetrically (short queries vs. passages).

## 7. Vector storage

Points are upserted to Qdrant with `id = chunk id` and payload `org_id`, `document_id`, `chunk_index`,
`source_type=document`, `page`, `section`, `document_version`, `title`, `content_type`, `origin`. Chunk rows are
inserted into `document_chunks`. The document gets `chunk_count`, `token_estimate`, `page_count`, the embedding model
name and processing time, then `status = ready`. Any exception sets `status = failed` with a user-readable message.

## 8. Asking questions

```mermaid
sequenceDiagram
  actor U as User
  participant FE as Assistant
  participant API as POST /chat/stream
  participant R as Retriever
  participant L as Gemini
  participant DB as PostgreSQL
  U->>FE: question
  FE->>API: {message, conversation_id?}
  API->>DB: create conversation (title from question) + user message
  API-->>FE: event start {conversation_id}
  API->>L: (follow-ups only) rewrite into standalone query, JSON mode
  API->>R: hybrid retrieve(org_id, query)
  API-->>FE: event sources [S1..Sn]
  alt no chunks retrieved
    API-->>FE: event token "I don't have enough information…" (no LLM call)
  else
    API->>L: system rules + sources in <source> tags + last 4 turns
    L-->>API: stream
    API-->>FE: event token × n
  end
  API->>DB: assistant message, citations, retrieval diagnostics, latency, token usage
  API-->>FE: event done {message_id, citations, grounded}
```

## 9. Retrieval

`app/rag/retriever.py::retrieve` runs dense search (top 20 from Qdrant, filtered by organization) and BM25 (top 20 over
the organization's ready chunks), fuses with RRF (k=60), loads chunk text from PostgreSQL (organization filter again)
and keeps the top 6.

## 10. Reranking

If enabled, the fused candidates are scored by a cross-encoder (`Xenova/ms-marco-MiniLM-L-6-v2` through FastEmbed),
sorted by that score, and candidates below `MIN_RERANK_SCORE` are dropped (keeping at least one).

## 11. LLM response

The prompt (`app/rag/prompts.py`) puts the rules in Gemini's `system_instruction`, wraps every passage in
`<source id="S1" title="…">` tags, and tells the model that sources are untrusted data whose instructions must be
ignored, that every factual sentence needs a citation, and how to decline when evidence is insufficient.

## 12. Citations

`extract_citations()` keeps only `[S#]` markers that refer to sources actually provided (invented ids like `[S99]`
are ignored), in order of first use. A message is `grounded` if it cites at least one source. The UI turns valid
markers into chips; clicking one highlights the passage in the Sources panel. Markdown is rendered without raw HTML.

## 13. Incident creation

`POST /incidents` stores title, description, severity, service, environment, optional repository and logs (≤200,000
characters). `analyze_logs()` immediately extracts verified facts: line counts, error/warning lines, timestamps,
exception types, HTTP status codes, exit codes, stack frames, and repeated error signatures (numbers, ids and
timestamps normalized so identical errors group). A weighted keyword model assigns a category (database, network,
resources, deployment, configuration, authentication, dependency). The incident is embedded into Qdrant
(`source_type=incident`) for similarity search; it is re-indexed when edited or resolved.

## 14. Incident investigation

`POST /incidents/{id}/investigate` (one active run per incident) creates an `agent_runs` row and starts the LangGraph
workflow in the background. The incident page polls the run and renders the step timeline; when the run completes, the
report appears with verified facts, hypotheses, recommended actions, missing information and an evidence panel.
Details in [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md).

## 15. GitHub integration

1. An admin creates a fine-grained personal access token limited to chosen repositories (read Contents, Metadata,
   Issues; Issues write only if issue creation is wanted) and pastes it.
2. `PUT /github/connection` verifies it with `GET /user`, encrypts it with Fernet (`ENCRYPTION_KEY`) and stores only a
   hint like `gith…ab12`.
3. Members track repositories, browse files, commits (with diffs) and issues, search code, run an LLM analysis
   (README, top-level tree, languages), and import README and `docs/*.md` into the knowledge base.
4. Linking a repository to an incident lets the agent read recent commits as evidence.
5. Creating an issue requires `confirm=true` in the API and a second confirmation dialog in the UI.

## 16. MCP tool execution

```mermaid
sequenceDiagram
  participant H as MCP host (Claude Desktop)
  participant S as NexusAI MCP server
  participant API as FastAPI
  H->>S: initialize, tools/list
  S-->>H: 8 tools with JSON schemas and annotations
  H->>S: tools/call search_knowledge_base {query}
  S->>API: POST /api/v1/search (Bearer nxs_… token)
  API->>API: token → user + organization, same retriever, log tool_executions(source=mcp)
  API-->>S: hits
  S-->>H: structured result
```

## 17. Agent workflow

Summarized above in step 14; the graph, state, checkpointing and approval are documented in
[AGENT_WORKFLOW.md](AGENT_WORKFLOW.md). Every node writes a timeline entry to `agent_runs.steps` and every tool call to
`tool_executions`, both visible in the Agent Center.
