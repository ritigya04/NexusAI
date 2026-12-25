# API documentation

Base URL: `http://localhost:8000/api/v1` (in the browser, the same path on the Next.js origin is proxied to it).
Interactive documentation generated from the code: **http://localhost:8000/docs** (Swagger UI) and `/redoc`.

## Authentication

| Method | How | Used by |
| --- | --- | --- |
| Session cookie | `POST /auth/login` or `/auth/register` sets `nexus_session` (JWT, httpOnly, SameSite=Lax, `Secure` in production) | the web app |
| API token | `Authorization: Bearer nxs_…` created in Settings → API tokens; bound to one user and one organization; scopes `read` or `read`+`write` | MCP server, scripts |

The organization a request acts on always comes from the session or token, never from the request body.

**Access levels** in the tables below: `public`, `signed in (session cookie)`, or a minimum organization role
(`viewer+`, `member+`, `admin+`, `owner+`). `(write scope)` means an API token must also have the `write` scope.

## Errors

Every error uses one shape:

```json
{ "error": { "code": "not_found", "message": "Document not found", "details": null } }
```

| Status | Typical `code` |
| --- | --- |
| 400 | `confirmation_required`, `bad_request`, `invalid_token` (reset link), `invalid_code` (sign-in or sign-up code), `disposable_email`, `turnstile_required`, `turnstile_failed` |
| 401 | `unauthenticated`, `invalid_credentials`, `github_auth_failed` |
| 403 | `forbidden`, `no_organization`, `email_not_verified` (sign-up started but the code was never entered) |
| 404 | `not_found`, `repository_not_tracked`, `github_not_found` |
| 409 | `conflict`, `email_taken`, `duplicate_document` |
| 503 | `email_not_configured` (password reset and sign-in codes need an email provider), `turnstile_unavailable` (Cloudflare could not be reached; sign-up fails closed) |
| 413 | `file_too_large`, `github_file_too_large` |
| 415 | `unsupported_file` |
| 422 | `validation_error` (`details` lists `{field, message}`) |
| 429 | `rate_limited`, `github_rate_limited` (with `Retry-After`) |
| 502 | `github_error` |
| 503 | `llm_not_configured`, `llm_error`, `qdrant_unavailable`, `github_not_connected` |
| 500 | `internal_error` (details are logged server-side only) |

## Pagination

List endpoints accept `limit` and `offset` and return:

```json
{ "items": [...], "total": 42, "limit": 25, "offset": 0 }
```

## Streaming chat (Server-Sent Events)

`POST /chat/stream` with `{"message": "...", "conversation_id": null, "document_ids": null}` responds with
`text/event-stream`:

```
event: start
data: {"conversation_id": "1f0…", "user_message_id": "8c2…"}

event: sources
data: {"query": "standalone query", "rewritten": false, "sources": [{"id": "S1", "chunk_id": "…", "document_id": "…", "title": "Database runbook", "page": null, "section": "Database runbook > Connection pool exhausted", "snippet": "…", "score": 4.21}]}

event: token
data: {"text": "Raise DB_POOL_SIZE "}

event: done
data: {"message_id": "…", "citations": [{"id": "S1", …}], "grounded": true, "latency_ms": 1840, "usage": {"prompt_tokens": 1520, "completion_tokens": 140}}
```

On failure an `event: error` with `{"code", "message"}` replaces the remaining events.

## Examples

Register (sets the session cookie):

```http
POST /api/v1/auth/register
Content-Type: application/json

{"email": "priya@example.com", "full_name": "Priya Raman", "password": "CorrectHorse9", "organization_name": "Acme Platform"}
```

```json
{
  "user": {"id": "b834…", "email": "priya@example.com", "full_name": "Priya Raman", "created_at": "2026-12-24T08:56:08Z", "last_login_at": null},
  "organization": {"id": "38df…", "name": "Acme Platform", "slug": "acme-platform-3fa2c1", "created_at": "…"},
  "role": "owner",
  "memberships": [{"organization": {"…": "…"}, "role": "owner"}]
}
```

Upload a document (PowerShell 7):

```powershell
curl.exe -b cookies.txt -F "file=@evaluation\sample_docs\payments-api.md" http://localhost:8000/api/v1/documents
```

```json
{"id": "5e1…", "title": "payments-api.md", "content_type": "md", "status": "queued", "chunk_count": 0, "version": 1, "…": "…"}
```

Search (no LLM):

```http
POST /api/v1/search
{"query": "PAY_TIMEOUT_504", "mode": "hybrid", "rerank": true, "top_k": 5}
```

```json
{"query": "PAY_TIMEOUT_504", "mode": "hybrid", "reranked": true,
 "hits": [{"chunk_id": "…", "document_id": "…", "title": "Payments API", "text": "| Code | Meaning | Retry? |…", "page": null,
           "section": "Payments API > Error codes", "score": 0.0328, "dense_rank": 1, "sparse_rank": 1, "rerank_score": 6.4}],
 "timings_ms": {"embed": 9, "dense": 4, "sparse": 2, "rerank": 38}, "candidates": {"dense": 18, "sparse": 8, "fused": 18}}
```

Create an incident and investigate:

```http
POST /api/v1/incidents
{"title": "Checkout returns 503 after deploy", "severity": "sev2", "service": "checkout", "logs": "2026-12-18T14:06:03Z ERROR sqlalchemy.exc.TimeoutError: QueuePool limit…"}

POST /api/v1/incidents/{id}/investigate      → 202 AgentRunOut {"status": "queued", …}
GET  /api/v1/agents/runs/{run_id}            → poll until "completed" or "awaiting_approval"
POST /api/v1/agents/runs/{run_id}/approval   {"approved_action_ids": ["A1"], "comment": "ok"}
```

Create a GitHub issue (two-step):

```http
POST /api/v1/github/repositories/{repo_id}/issues
{"title": "Increase DB pool size", "body": "…"}
→ 400 {"error": {"code": "confirmation_required", "details": {"preview": {…}}}}

POST /api/v1/github/repositories/{repo_id}/issues
{"title": "Increase DB pool size", "body": "…", "confirm": true}
→ 201 {"number": 42, "html_url": "https://github.com/acme/checkout/issues/42", "title": "Increase DB pool size"}
```

Evaluation run:

```http
POST /api/v1/evaluations/runs
{"name": "baseline", "top_k": 5, "evaluate_generation": false,
 "items": [{"question": "Is PAY_TIMEOUT_504 safe to retry?", "expected_documents": ["payments-api.md"], "expected_phrases": ["PAY_TIMEOUT_504"]}]}
```

## Endpoint reference

<!-- Generated by backend/scripts/generate_api_docs.py. Do not edit by hand. -->

### Auth

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/auth/register` | public | `email`, `full_name`, `password`, `organization_name`, `turnstile_token`? | with email verification on: 202 `{"status":"verification_required"}` and a code is emailed (nothing is created yet); otherwise 201 and signed in |
| POST | `/api/v1/auth/register/verify` | public | `email`, `code` | creates the verified account and organization, signs in (201) |
| POST | `/api/v1/auth/register/resend` | public | `email` | 202 always; emails a new code if a sign-up is pending |
| POST | `/api/v1/auth/login` | public | `email`, `password` | login |
| POST | `/api/v1/auth/logout` | public |  | logout |
| GET | `/api/v1/auth/session` | signed in (session cookie) |  | session (includes `is_owner`) |
| GET | `/api/v1/auth/options` | public |  | `email_sign_in`, `signup_verification` (bools) and `turnstile_site_key` (public key or null) |
| POST | `/api/v1/auth/password/forgot` | public | `email` | 202 always; emails a reset link if the account exists |
| POST | `/api/v1/auth/password/reset` | public | `token`, `password` | sets the password, signs out every session |
| POST | `/api/v1/auth/code/request` | public | `email` | 202 always; emails a 6-digit code if the account exists |
| POST | `/api/v1/auth/code/verify` | public | `email`, `code` | signs in (sets the session cookie) |

### Analytics

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/analytics/events` | public | `events`: 1–20 of `{name: page_view\|client_error, path, session_id, referrer?, device?, os?, browser?, kind?}` | 204 always; ignored for bots, Do Not Track/GPC and the owner |
| GET | `/api/v1/owner/insights?days=1..180` | owners in `OWNER_EMAILS` | | visitors, devices, OS, browsers, countries, referrers, pages, funnel, product use, health. 404 for everyone else |

### Users

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/users/me` | viewer+ |  | me |
| PATCH | `/api/v1/users/me` | viewer+ | `full_name` | update me |
| POST | `/api/v1/users/me/password` | viewer+ | `current_password`, `new_password` | change password |

### Organizations

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/organizations` | signed in (session cookie) | `name` | create org |
| POST | `/api/v1/organizations/switch` | signed in (session cookie) | `organization_id` | switch org |
| GET | `/api/v1/organizations/current` | viewer+ |  | current |
| PATCH | `/api/v1/organizations/current` | admin+ (write scope) | `name` | update current |
| GET | `/api/v1/organizations/current/members` | viewer+ |  | list members |
| POST | `/api/v1/organizations/current/members` | admin+ (write scope) | `email`, `role`? | Add an existing NexusAI user to this organization (no email invites in this version). |
| PATCH | `/api/v1/organizations/current/members/{user_id}` | admin+ (write scope) | `role` | update member |
| DELETE | `/api/v1/organizations/current/members/{user_id}` | admin+ (write scope) |  | remove member |
| DELETE | `/api/v1/organizations/current` | owner+ (write scope) |  | Delete the organization and all its data (vectors are removed by the knowledge service). |
| GET | `/api/v1/organizations/current/audit-logs` | admin+ (write scope) |  | audit logs |

### Api Tokens

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/tokens` | viewer+ |  | list tokens |
| POST | `/api/v1/tokens` | viewer+ | `name`, `scopes`?, `expires_in_days`? | create token |
| DELETE | `/api/v1/tokens/{token_id}` | viewer+ |  | revoke token |

### Documents

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/documents` | member+ (write scope) | multipart: `file`, optional `title` | Upload a PDF, DOCX, Markdown or TXT file. Processing continues in the background (status: queued). |
| POST | `/api/v1/documents/reindex` | admin+ (write scope) |  | Rebuild every vector of this organization from PostgreSQL and stored files. |
| GET | `/api/v1/documents` | viewer+ |  | list documents |
| GET | `/api/v1/documents/{document_id}` | viewer+ |  | get document |
| GET | `/api/v1/documents/{document_id}/chunks` | viewer+ |  | list chunks |
| POST | `/api/v1/documents/{document_id}/reprocess` | member+ (write scope) |  | reprocess |
| DELETE | `/api/v1/documents/{document_id}` | member+ (write scope) |  | delete document |

### Search

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/search` | viewer+ | `query`, `top_k`?, `mode`?, `rerank`?, `document_ids`? | Retrieval only (no LLM). Used by the knowledge base search box and the MCP server. |

### Chat

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/chat/stream` | viewer+ | `message`, `conversation_id`?, `document_ids`? | Ask a question. Responds with Server-Sent Events: |
| GET | `/api/v1/conversations` | viewer+ |  | list conversations |
| GET | `/api/v1/conversations/{conversation_id}` | viewer+ |  | get conversation |
| PATCH | `/api/v1/conversations/{conversation_id}` | viewer+ | `title` | rename conversation |
| DELETE | `/api/v1/conversations/{conversation_id}` | viewer+ |  | delete conversation |
| POST | `/api/v1/feedback` | viewer+ | `message_id`, `rating`, `comment`? | give feedback |

### Incidents

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/incidents` | member+ (write scope) | `title`, `description`?, `severity`?, `service`?, `environment`?, `logs`?, `repository_id`? | create |
| GET | `/api/v1/incidents` | viewer+ |  | list incidents |
| POST | `/api/v1/incidents/similar` | viewer+ | `query`, `limit`? | search similar |
| GET | `/api/v1/incidents/{incident_id}` | viewer+ |  | get |
| GET | `/api/v1/incidents/{incident_id}/logs` | viewer+ |  | Deployment/runtime logs attached to an incident (used by the MCP `get_deployment_logs` tool). |
| GET | `/api/v1/incidents/{incident_id}/similar` | viewer+ |  | similar to |
| PATCH | `/api/v1/incidents/{incident_id}` | member+ (write scope) | `title`?, `description`?, `severity`?, `status`?, `service`?, `environment`?, `logs`?, `resolution`?, `repository_id`? | update |
| DELETE | `/api/v1/incidents/{incident_id}` | member+ (write scope) |  | delete |
| POST | `/api/v1/incidents/{incident_id}/investigate` | member+ (write scope) |  | Start the LangGraph investigation agent for this incident. Poll /agents/runs/{id} for progress. |

### Github

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/github/status` | viewer+ |  | github status |
| PUT | `/api/v1/github/connection` | admin+ (write scope) | `token` | connect |
| DELETE | `/api/v1/github/connection` | admin+ (write scope) |  | disconnect |
| GET | `/api/v1/github/available-repositories` | viewer+ |  | Repositories the connected token can see (not yet necessarily tracked). |
| GET | `/api/v1/github/repositories` | viewer+ |  | list tracked |
| POST | `/api/v1/github/repositories` | member+ (write scope) | `full_name` | track |
| GET | `/api/v1/github/repositories/{repo_id}` | viewer+ |  | get repo |
| DELETE | `/api/v1/github/repositories/{repo_id}` | member+ (write scope) |  | untrack |
| GET | `/api/v1/github/repositories/{repo_id}/tree` | viewer+ |  | tree |
| GET | `/api/v1/github/repositories/{repo_id}/file` | viewer+ |  | file |
| GET | `/api/v1/github/repositories/{repo_id}/commits` | viewer+ |  | commits |
| GET | `/api/v1/github/repositories/{repo_id}/commits/{sha}` | viewer+ |  | commit |
| GET | `/api/v1/github/repositories/{repo_id}/issues` | viewer+ |  | issues |
| GET | `/api/v1/github/repositories/{repo_id}/search` | viewer+ |  | search code |
| POST | `/api/v1/github/repositories/{repo_id}/analyze` | member+ (write scope) |  | analyze |
| POST | `/api/v1/github/repositories/{repo_id}/sync-docs` | member+ (write scope) |  | sync docs |
| POST | `/api/v1/github/repositories/{repo_id}/issues` | member+ (write scope) | `title`, `body`?, `labels`?, `confirm`? | create issue |
| GET | `/api/v1/github/by-name/file` | viewer+ |  | file by name |
| GET | `/api/v1/github/by-name/commit` | viewer+ |  | commit by name |
| GET | `/api/v1/github/by-name/issues` | viewer+ |  | issues by name |
| GET | `/api/v1/github/by-name/search` | viewer+ |  | search by name |
| POST | `/api/v1/github/by-name/issues` | member+ (write scope) | `title`, `body`?, `labels`?, `confirm`? | create issue by name |

### Agents

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/agents/runs` | viewer+ |  | list runs |
| GET | `/api/v1/agents/runs/{run_id}` | viewer+ |  | get run |
| POST | `/api/v1/agents/runs/{run_id}/approval` | member+ (write scope) | `approved_action_ids`?, `comment`? | Human-in-the-loop decision. Only listed action ids are executed; everything else is rejected. |
| POST | `/api/v1/agents/runs/{run_id}/cancel` | member+ (write scope) |  | cancel |
| GET | `/api/v1/agents/tool-executions` | viewer+ |  | tool executions |

### Evaluation & Monitoring

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/evaluations/runs` | member+ (write scope) | `name`?, `items`, `top_k`?, `configurations`?, `evaluate_generation`? | create run |
| GET | `/api/v1/evaluations/runs` | viewer+ |  | list runs |
| GET | `/api/v1/evaluations/runs/{run_id}` | viewer+ |  | get run |
| GET | `/api/v1/evaluations/metrics` | viewer+ |  | Operational metrics for the dashboard and the Evaluation & Monitoring page. |

### Health

| Method | Path | Access | Body | Description |
| --- | --- | --- | --- | --- |
| GET | `/health` | public |  | Liveness: the process is up. |
| GET | `/health/ready` | public |  | Readiness: dependencies are reachable. Used by Docker and the hosting platform. |

