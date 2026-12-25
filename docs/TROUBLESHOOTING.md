# Troubleshooting

Start with `http://localhost:8000/health/ready`; it tells you whether the database, Qdrant and the LLM are available.
Backend logs are in the terminal running uvicorn (JSON lines).

## Setup

| Symptom | Cause | Fix |
| --- | --- | --- |
| `uv` / `node` / `docker` "is not recognized" | not installed or terminal opened before install | install it, then open a new PowerShell window (PATH refreshes only in new windows) |
| `running scripts is disabled on this system` | PowerShell execution policy | run scripts as `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1` |
| `npm install` fails with `Cannot read properties of null (reading 'edgesOut')` | npm peer-dependency resolver bug with the React Three Fiber peer chain | use `npm ci` (lockfile) and keep `frontend/.npmrc` (`legacy-peer-deps=true`) |
| `uv sync` tries to compile packages | wrong Python version | `uv python install 3.12`; the project pins 3.12 via `.python-version` |
| Random file-lock errors in `node_modules` or `.venv` | project inside OneDrive | move it to `C:\dev\nexusai` |
| Lines end with `^M`, `/bin/sh^M: bad interpreter` in Docker | CRLF line endings | `git config --global core.autocrlf input`; `.gitattributes` enforces LF |

## Docker, PostgreSQL, Qdrant

| Symptom | Cause | Fix |
| --- | --- | --- |
| `error during connect … dockerDesktopLinuxEngine` | Docker Desktop not running | start it and wait for "Engine running" |
| `port is already allocated` (5432, 6333, 8000, 3000) | another service uses the port | stop it (`Get-NetTCPConnection -LocalPort 5432` shows the process) or change the host port in `docker-compose.yml` and the URLs in `.env` |
| `connection refused` to `localhost:5432` | container still starting | `docker compose ps` until postgres is healthy |
| `password authentication failed for user "nexus"` | volume created with another password | `docker compose down -v` (deletes local data) and start again |
| `relation "users" does not exist` | migrations not applied | `cd backend; uv run alembic upgrade head` |
| `/health/ready` → `qdrant: unavailable` | Qdrant not running, wrong URL or API key | `docker compose up -d qdrant`; check `QDRANT_URL`/`QDRANT_API_KEY` |
| `vector_dimension_mismatch` | collection created with another embedding model | set a new `QDRANT_COLLECTION` and use Rebuild index |
| Search returns nothing but documents are `ready` | vectors lost (Qdrant volume reset, cloud cluster deleted) | Knowledge Base → Rebuild index (admin) |

## Documents

| Symptom | Cause | Fix |
| --- | --- | --- |
| `415 unsupported_file` | extension not PDF/DOCX/MD/TXT, or content does not match the extension | export to a supported format; renamed files are rejected on purpose |
| `413 file_too_large` | over `MAX_UPLOAD_MB` (20) | split the file or raise the limit |
| `409 duplicate_document` | identical file already uploaded | the message names the existing document |
| Status `failed`: "No extractable text … OCR" | scanned PDF | OCR it first (for example with OCRmyPDF), then upload |
| Stuck in `processing` | backend restarted during ingestion | open the document → Reprocess |
| First upload very slow or fails with a download error | embedding models downloading (~200 MB) or Hugging Face blocked by a proxy | wait, or pre-download (SETUP_GUIDE step 8); on restricted networks set `HF_ENDPOINT` to an allowed mirror |

## Assistant and LLM

| Symptom | Cause | Fix |
| --- | --- | --- |
| "No LLM is configured" (`llm_not_configured`) | `GEMINI_API_KEY` missing | set it in `backend\.env`, restart the backend |
| `Gemini 400 ... API key` | invalid key | check `GEMINI_API_KEY` in `backend\.env` |
| `Gemini 403` / `404` for the model | the key cannot use that model (Google limits 2.5 models to keys that used them before) | set `GEMINI_MODEL=gemini-3.5-flash-lite` (default) or another current model, restart the backend |
| `Gemini 503 UNAVAILABLE ... high demand` or `504` | Google is overloaded (retried once automatically) | try again shortly, or switch to a less busy model |
| `Gemini 429 RESOURCE_EXHAUSTED` | free-tier quota: a few requests per minute and a daily cap | wait a minute; evaluations wait and retry automatically and report how many answers were scored. If it persists all day, the daily quota is used up |
| Browser shows "network error" during a slow answer | a proxy closed the silent connection | fixed: the backend sends keep-alives every 10 s and the Next.js proxy waits up to 5 minutes |
| Answer says "I don't have enough information" | retrieval found nothing relevant | upload the relevant document; check the query in Knowledge Base → Retrieval test |
| Answer is cut off with "The response was interrupted" | stream aborted (Stop button, network, LLM error) | ask again; check backend logs |
| Streaming arrives all at once | a proxy buffers SSE | the backend sends `X-Accel-Buffering: no`; disable buffering in custom proxies |
| `429 rate_limited` | a rate limit was hit, for example more than `RATE_LIMIT_CHAT_PER_MIN` (30) questions per minute | wait the number of seconds in the message (also in the `Retry-After` header) or raise the matching `RATE_LIMIT_*` setting in `backend\.env` |
| `413 payload_too_large` | an upload over `MAX_UPLOAD_MB` (20) or a JSON body over `MAX_JSON_BODY_KB` (1024) | split the file or the pasted logs, or raise the limit |

## Authentication

| Symptom | Cause | Fix |
| --- | --- | --- |
| Redirect loop between `/login` and `/dashboard` | stale cookie | fixed automatically (the client clears it on 401); otherwise clear cookies for the site |
| Logged out right after login in production | `COOKIE_SECURE=true` over plain HTTP, or frontend calling the backend domain directly | serve over HTTPS and call the API through the Next.js `/api/v1` proxy |
| `403 forbidden` on an action | role too low (viewers are read-only; GitHub connection and members need admin) | ask an admin to change your role |
| `403` from the MCP server for `create_github_issue` | read-only API token | create a token with "Read and write" |

## GitHub

| Symptom | Cause | Fix |
| --- | --- | --- |
| `github_auth_failed` when connecting | token wrong, expired or revoked | create a new fine-grained token |
| Repository missing from "Add repository" | token not granted access to it | edit the token's repository access on GitHub |
| `github_not_found` for a file or issue | path wrong, or the token lacks Contents/Issues permission | check permissions |
| `github_rate_limited` | 5,000 requests/hour (code search has a lower limit) | wait until the reset |
| Code search finds nothing | GitHub indexes only default branches and may lag after pushes | use the file browser |
| `credential_decrypt_failed` | `ENCRYPTION_KEY` changed | restore the old key or reconnect GitHub |

## MCP

| Symptom | Cause | Fix |
| --- | --- | --- |
| Server exits: `NEXUS_API_TOKEN is not set` | missing token | create one in Settings → API tokens, put it in `mcp-server\.env` |
| Claude Desktop shows no tools | config path, JSON syntax or `uv` not on PATH for Claude | validate the JSON; use the full path from `where.exe uv`; check Claude's MCP logs (`%APPDATA%\Claude\logs`) |
| HTTP client gets 401 | `MCP_SERVER_TOKEN` set but not sent | configure the client to send `Authorization: Bearer <token>` |
| `repository_not_tracked` | repository not connected in NexusAI | add it in GitHub Intelligence |
| `Invalid API token` | token revoked, expired, or user removed from the organization | create a new token |

## Frontend

| Symptom | Cause | Fix |
| --- | --- | --- |
| "Cannot reach the NexusAI server" | backend not running or `BACKEND_URL` wrong | start the backend; check `frontend\.env.local` and restart `npm run dev` |
| `ChunkLoadError` after rebuilding | browser or `next start` serving an old build | stop the server, delete `frontend\.next`, rebuild, hard-refresh the browser |
| 3D graphic replaced by a static logo | WebGL unavailable (some VMs, remote desktops) | expected fallback |

## Tests

| Symptom | Cause | Fix |
| --- | --- | --- |
| Backend tests try to reach Hugging Face or Gemini | environment variables leaking into tests | tests set `EMBEDDING_PROVIDER=hash` and clear `GEMINI_API_KEY` themselves; run from `backend/` with `uv run pytest` |
| PostgreSQL test run fails to connect | `TEST_DATABASE_URL` database missing | create it (SETUP_GUIDE step 13) |
| `Cannot find module '@testing-library/dom'` | installed with `npm install` ignoring peers | `npm ci` (it is a dev dependency in the lockfile) |
