# Database schema

PostgreSQL is the source of truth; Qdrant holds derived vectors that can be rebuilt from it. Models live in
`backend/app/models/`, the migration in `backend/alembic/versions/`. Types are portable (`Uuid`, `JSON` that becomes
`JSONB` on PostgreSQL), so the same migration runs on PostgreSQL and on SQLite in tests. All timestamps are
timezone-aware UTC. All primary keys are UUIDv4.

## ER diagram

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
  USERS ||--o{ ORGANIZATION_MEMBERS : joins
  ORGANIZATIONS ||--o{ API_TOKENS : scopes
  USERS ||--o{ API_TOKENS : owns
  ORGANIZATIONS ||--o{ DOCUMENTS : owns
  DOCUMENTS ||--o{ DOCUMENT_CHUNKS : "split into"
  ORGANIZATIONS ||--o{ CONVERSATIONS : owns
  USERS ||--o{ CONVERSATIONS : starts
  CONVERSATIONS ||--o{ MESSAGES : contains
  MESSAGES ||--o{ FEEDBACK : receives
  ORGANIZATIONS ||--o| GITHUB_CONNECTIONS : "has at most one"
  ORGANIZATIONS ||--o{ REPOSITORIES : tracks
  REPOSITORIES ||--o{ INCIDENTS : "linked to"
  ORGANIZATIONS ||--o{ INCIDENTS : owns
  INCIDENTS ||--o{ AGENT_RUNS : "investigated by"
  AGENT_RUNS ||--o{ TOOL_EXECUTIONS : calls
  ORGANIZATIONS ||--o{ LLM_CALLS : bills
  ORGANIZATIONS ||--o{ EVAL_RUNS : runs
  ORGANIZATIONS ||--o{ AUDIT_LOGS : records

  USERS {
    uuid id PK
    string email UK
    string full_name
    string password_hash
    bool is_active
    timestamptz last_login_at
  }
  ORGANIZATIONS {
    uuid id PK
    string name
    string slug UK
  }
  ORGANIZATION_MEMBERS {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    string role
  }
  API_TOKENS {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    string token_hash UK
    json scopes
    timestamptz expires_at
    timestamptz revoked_at
  }
  DOCUMENTS {
    uuid id PK
    uuid organization_id FK
    string title
    string content_type
    string status
    int version
    int chunk_count
    string checksum_sha256
    string storage_key
  }
  DOCUMENT_CHUNKS {
    uuid id PK
    uuid organization_id FK
    uuid document_id FK
    int version
    int chunk_index
    text text
    int page
    string section
  }
  CONVERSATIONS {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    string title
  }
  MESSAGES {
    uuid id PK
    uuid conversation_id FK
    uuid organization_id FK
    string role
    text content
    json citations
    json retrieval
    bool grounded
  }
  FEEDBACK {
    uuid id PK
    uuid message_id FK
    uuid user_id FK
    int rating
    text comment
  }
  GITHUB_CONNECTIONS {
    uuid id PK
    uuid organization_id FK, UK
    string github_login
    text encrypted_token
  }
  REPOSITORIES {
    uuid id PK
    uuid organization_id FK
    string full_name
    json analysis
  }
  INCIDENTS {
    uuid id PK
    uuid organization_id FK
    uuid repository_id FK
    string severity
    string status
    text logs
    json log_analysis
    json report
  }
  AGENT_RUNS {
    uuid id PK
    uuid organization_id FK
    uuid incident_id FK
    string status
    json steps
    json proposed_actions
    json result
  }
  TOOL_EXECUTIONS {
    uuid id PK
    uuid organization_id FK
    uuid agent_run_id FK
    string tool_name
    string source
    string status
    int latency_ms
  }
  LLM_CALLS {
    uuid id PK
    uuid organization_id FK
    string purpose
    string model
    int prompt_tokens
    int completion_tokens
    float estimated_cost_usd
  }
  EVAL_RUNS {
    uuid id PK
    uuid organization_id FK
    string status
    json dataset
    json summary
    json results
  }
  AUDIT_LOGS {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    string action
    json details
    string ip_address
  }
```

## Tables

Every table except `users` and `organizations` has `organization_id → organizations.id ON DELETE CASCADE`.
`created_at` / `updated_at` exist on all tables except the append-only logs (`audit_logs`, `tool_executions`,
`llm_calls`), which have only `created_at`.

### users
| Column | Type | Notes |
| --- | --- | --- |
| email | varchar(320) | unique, indexed, stored lowercase |
| full_name | varchar(120) | |
| password_hash | varchar(255) | Argon2id |
| is_active | bool | inactive users cannot log in |
| last_login_at | timestamptz | |
| sessions_valid_after | timestamptz | session cookies issued before this are rejected (set by a password reset) |
| email_verified_at | timestamptz | when the person proved they own the address (sign-up code, email sign-in code or reset link) |

### pending_signups
Sign-ups waiting for their emailed code; no user or organization exists yet. `email` (unique), `full_name`,
`password_hash` (Argon2id), `organization_name`, `code_hash` (HMAC, bound to the row id), `code_expires_at`,
`attempts`, `expires_at` (24 hours). A new sign-up for the same email replaces the row; expired rows are deleted on
the next sign-up.

### auth_codes
One-time password-reset tokens and email sign-in codes. `user_id` (FK, cascade), `purpose` (`password_reset` |
`login_code`), `code_hash` (unique; SHA-256 of the reset token, or HMAC of the code keyed by `JWT_SECRET`),
`expires_at`, `used_at`, `attempts`. Index `(user_id, purpose)`. The plain token or code is never stored.

### analytics_events
Anonymous page views for the owner's Insights page. `day` (local date in `ANALYTICS_TIMEZONE`), `name`
(`page_view` | `client_error`), `path` (ids replaced by `:id`), `visitor` (HMAC of IP + user-agent, never the raw
IP), `session_id` (random per browser tab), `user_id`/`org_id` (from the session cookie, when signed in), `device`,
`os`, `browser`, `country`, `referrer` (site name), `props`. Indexes `(day, name)`, `created_at`, `visitor`. Rows
older than `ANALYTICS_RETENTION_DAYS` are deleted.

### stored_files
Original uploads when `STORAGE_BACKEND=database` (free hosting without object storage): `key` (primary key, same
as `documents.storage_key`), `content_type`, `size`, `data` (bytea), `created_at`.

### organizations
`name`, `slug` (unique, name + random suffix). Tenant root: deleting a row cascades to all tenant data.

### organization_members
`organization_id`, `user_id` (both FK, CASCADE), `role` with `CHECK role IN ('owner','admin','member','viewer')`,
`UNIQUE(organization_id, user_id)`.

### api_tokens
`token_hash` (SHA-256 of the token, unique; the plaintext is shown once), `token_prefix` (first 12 characters for
display), `scopes` (JSON list), `last_used_at`, `expires_at`, `revoked_at`. A token is valid only while the user is
still a member of the organization.

### documents
| Column | Notes |
| --- | --- |
| title, filename | title defaults to the file name; replaced by the document's own title (H1 / PDF metadata) when found |
| content_type | `pdf`, `txt`, `md`, `docx` |
| size_bytes, checksum_sha256 | duplicates are rejected per organization by checksum |
| storage_key | `org_id/document_id/filename` in local storage or R2 |
| source_type, source_ref | `upload` or `github` (`owner/repo:path`) |
| status | `CHECK IN ('queued','processing','ready','failed')`, `error_message` when failed |
| version | incremented on reprocess; stored on chunks and vector payloads |
| page_count, chunk_count, token_estimate, metadata (JSON, column name `metadata`), processed_at | |
Index: `(organization_id, created_at)`.

### document_chunks
`document_id` (CASCADE), `version`, `chunk_index`, `text`, `page`, `section`, `char_start`, `char_end`,
`token_estimate`. `UNIQUE(document_id, version, chunk_index)`. Index on `organization_id` (BM25 index build) and
`document_id`. `id` equals the Qdrant point id.

### conversations / messages / feedback
- `conversations`: `user_id`, `title`. Index `(organization_id, user_id, updated_at)`. Conversations are private to
  their user.
- `messages`: `role CHECK IN ('user','assistant')`, `content`, `citations` (JSON list of cited sources), `retrieval`
  (JSON: rewritten query, all sources, ranks, timings, token usage), `grounded`, `latency_ms`, `status`
  (`complete`/`error`). Index `(conversation_id, created_at)`.
- `feedback`: `rating CHECK IN (-1, 1)`, `comment`, `UNIQUE(message_id, user_id)` (re-rating updates the row).

### github_connections / repositories
- `github_connections`: one per organization (`organization_id` unique), `github_login`, `encrypted_token` (Fernet),
  `token_hint`, `scopes`.
- `repositories`: `full_name` (`UNIQUE(organization_id, full_name)`), `default_branch`, `description`, `private`,
  `language`, `html_url`, `analysis` (JSON from the LLM analysis), `analyzed_at`.

### incidents
`title`, `description`, `severity CHECK IN ('sev1'..'sev4')`, `status CHECK IN
('open','investigating','mitigated','resolved')`, `service`, `environment`, `logs` (≤200,000 characters),
`category`, `log_analysis` (JSON from the deterministic parser), `report` (JSON from the agent), `resolution`,
`resolved_at`, `repository_id → repositories.id ON DELETE SET NULL`. Index `(organization_id, created_at)`.

### agent_runs / tool_executions
- `agent_runs`: `incident_id` (CASCADE), `workflow`, `status CHECK IN ('queued','running','awaiting_approval',
  'completed','failed','cancelled')`, `current_step`, `steps` (timeline JSON), `proposed_actions` (JSON, later with
  execution results), `result`, `error`, `started_at`, `finished_at`.
- `tool_executions`: `agent_run_id` (nullable: MCP calls have none), `tool_name`, `source` (`agent` or `mcp`),
  `status`, `input` (truncated JSON), `output_summary`, `error`, `latency_ms`.

### llm_calls
One row per LLM request: `purpose` (`chat_answer`, `query_rewrite`, `agent_plan`, `agent_evaluate`, `repo_analysis`,
`eval_judge`), `model`, `status`, `prompt_tokens`, `completion_tokens` (includes Gemini thinking tokens when reported),
`latency_ms`, `estimated_cost_usd` (from configured prices), `error`.

### eval_runs
`name`, `status`, `dataset` (JSON items), `config` (`top_k`, configurations, `evaluate_generation`), `summary`
(metrics per configuration), `results` (per question), `item_count`, `error`.

### audit_logs
`action` (for example `user.login`, `document.delete`, `member.role_change`, `github.connect`, `github.issue_create`,
`agent.approval`, `knowledge.reindex`), `target_type`, `target_id`, `details` (JSON), `ip_address`. Index
`(organization_id, created_at)`.

### LangGraph checkpoint tables
When `DATABASE_URL` is PostgreSQL, LangGraph's `PostgresSaver.setup()` creates `checkpoints`, `checkpoint_blobs`,
`checkpoint_writes` and `checkpoint_migrations`. They are managed by LangGraph, not by Alembic, keyed by
`thread_id = agent run id`.

## Migrations

```powershell
cd backend
uv run alembic upgrade head                                # apply
uv run alembic current                                     # show revision
uv run alembic revision --autogenerate -m "add x column"  # after changing a model; review the file
uv run alembic check                                       # fails if models and migrations differ
uv run alembic downgrade -1                                # undo the last migration
```

`tests/test_migrations.py` runs upgrade, `check` and downgrade on every test run, so a model change without a
migration fails CI. The Docker image runs `alembic upgrade head` on start.

## Qdrant collection

| Setting | Value |
| --- | --- |
| Collection | `QDRANT_COLLECTION` (default `nexus_chunks`) |
| Vector | 384 dimensions (`EMBEDDING_DIM`), cosine distance |
| Payload indexes | `org_id`, `source_type`, `document_id` (keyword) |

Document chunk payload:

```json
{
  "org_id": "38dfaa6e-…",
  "source_type": "document",
  "document_id": "5e1c…",
  "chunk_index": 3,
  "content_type": "md",
  "origin": "upload",
  "page": null,
  "section": "Payments API > Retries",
  "document_version": 1,
  "title": "Payments API"
}
```

Incident payload: `org_id`, `source_type: "incident"`, `incident_id`, `title`, `status`, `severity`.

If the embedding model or dimension changes, use a new `QDRANT_COLLECTION` and rebuild with
`POST /api/v1/documents/reindex`; the backend refuses to write into a collection with a different dimension.
