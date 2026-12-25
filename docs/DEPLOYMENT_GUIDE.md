# Deployment guide

Target setup (all have free tiers; limits below were checked in December 2026 and change over time, so verify them):

```mermaid
flowchart LR
  U[Users] --> V[Vercel: Next.js]
  V -->|/api/v1 rewrite| R[Render: FastAPI Docker]
  M[MCP clients] --> MS[MCP server: local or Render]
  MS --> R
  R --> N[(Neon PostgreSQL)]
  R --> Q[(Qdrant Cloud)]
  R --> C[(Cloudflare R2)]
  R --> G[Gemini API]
  R --> GH[GitHub API]
```

| Service | Free tier | Watch out for |
| --- | --- | --- |
| Vercel Hobby | free, personal/non-commercial use | build env must include `BACKEND_URL` |
| Render web service | free instance: spins down after 15 min without traffic, ~1 min cold start, 750 instance hours/month, ephemeral disk, 512 MB RAM | free instance cannot hold BGE + reranker comfortably: use `RERANKER=none` or the Starter plan (about $7/month) |
| Neon PostgreSQL | 100 CU-hours per project per month, 1 GB storage per project, scales to zero after 5 min | first query after idle is slower (`pool_pre_ping` handles dropped connections) |
| Qdrant Cloud | 1 node, 0.5 vCPU, 1 GB RAM, 4 GB disk (~1M 384-d vectors) | free clusters are suspended after 1 week of inactivity and deleted after 4 weeks: resume them in the console; after deletion run **Rebuild index** |
| Cloudflare R2 | 10 GB-month storage, 1M writes, 10M reads per month, no egress fees | a payment method may be required to enable R2 |
| Gemini API | free tier in eligible countries, rate-limited | free-tier inputs may be used to improve Google products; costs are tracked as estimates in Monitoring |

Realistic cost: $0 for a demo that tolerates cold starts; about $7–15/month for a smooth demo (Render Starter plus
light paid Gemini usage).

## 1. Database: Neon

1. Create a project at https://neon.tech (region close to the backend).
2. Copy the connection string and change the scheme for psycopg 3:
   `postgresql+psycopg://USER:PASSWORD@HOST/DBNAME?sslmode=require`
3. Migrations run automatically when the backend container starts (`alembic upgrade head` in `start.sh`).

## 2. Vectors: Qdrant Cloud

1. https://cloud.qdrant.io → create a free cluster → create an API key.
2. `QDRANT_URL=https://<cluster-id>.<region>.cloud.qdrant.io:6333`, `QDRANT_API_KEY=<key>`.
3. The collection is created on first use with 384 dimensions and payload indexes.

## 3. Object storage: Cloudflare R2

1. Cloudflare dashboard → R2 → create bucket `nexusai-uploads` (keep it private).
2. R2 → Manage API tokens → create a token with Object Read & Write for that bucket.
3. Settings: `STORAGE_BACKEND=s3`, `S3_ENDPOINT_URL=https://<account-id>.r2.cloudflarestorage.com`,
   `S3_BUCKET=nexusai-uploads`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION=auto`.

Local disk must not be used on Render: its filesystem is wiped on every deploy, restart or spin-down.

## 4. Backend: Render

Option A, Blueprint: Render → New → Blueprint → your repository, blueprint file `infrastructure/render.yaml`. Fill in the
secrets marked `sync: false`.

Option B, manual: New → Web Service → your repository → Runtime **Docker**, Root Directory `backend`, Health Check Path
`/health`. Environment variables:

| Variable | Value |
| --- | --- |
| `ENVIRONMENT` | `production` (enables startup checks below) |
| `JWT_SECRET` | 48+ random characters |
| `ENCRYPTION_KEY` | Fernet key (keep a backup) |
| `COOKIE_SECURE` | `true` |
| `CORS_ORIGINS` | `https://<your-app>.vercel.app` (only needed for direct browser calls; the proxy makes requests server-side) |
| `DATABASE_URL` | Neon URL from step 1 |
| `QDRANT_URL`, `QDRANT_API_KEY` | step 2 |
| `STORAGE_BACKEND`, `S3_*` | step 3 |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | from AI Studio; `gemini-3.5-flash-lite` default (Google limits 2.5 models to keys that already used them) |
| `RERANKER` | `none` on the free 512 MB instance, `cross-encoder` on Starter or larger |
| `LLM_INPUT_PRICE_PER_M`, `LLM_OUTPUT_PRICE_PER_M` | current Gemini prices for cost estimates |

With `ENVIRONMENT=production` the backend refuses to start if `JWT_SECRET` is the default or shorter than 32
characters, `ENCRYPTION_KEY` is missing, or `COOKIE_SECURE` is false.

The Docker build downloads the embedding and reranker models into the image (`PRELOAD_MODELS=true`), so cold starts
do not download from Hugging Face.

Verify: `https://<backend>.onrender.com/health` → `{"status":"ok"}`; `/health/ready` → database and qdrant `ok`,
llm `configured`.

## 5. Frontend: Vercel

1. Vercel → Add New Project → import the repository → Root Directory `frontend` (framework auto-detected: Next.js).
2. Environment variable: `BACKEND_URL=https://<backend>.onrender.com` (Production and Preview). It is used at build
   time for the `/api/v1` rewrite and is never sent to browsers.
3. Deploy. Changing `BACKEND_URL` later requires a redeploy.

Because the browser calls `/api/v1` on the Vercel domain, the session cookie belongs to the Vercel domain. Keep
`COOKIE_SECURE=true`; SameSite=Lax works because the cookie is first-party.

Free Render instances sleep: the first request after 15 idle minutes takes about a minute, and Vercel's proxy may time
out during that window. Open `/health` on the backend before a demo, or use the Starter plan.

## 6. MCP server

Run it locally with STDIO for Claude Desktop (recommended) pointing at the deployed backend:
`NEXUS_API_URL=https://<backend>.onrender.com`. To host it, deploy `mcp-server/` as another Docker web service with
`MCP_HOST=0.0.0.0`, `MCP_SERVER_TOKEN` (required), `NEXUS_API_URL` and `NEXUS_API_TOKEN`, and use HTTPS.

## Production configuration checklist

- [ ] `ENVIRONMENT=production`, strong `JWT_SECRET`, backed-up `ENCRYPTION_KEY`, `COOKIE_SECURE=true`
- [ ] Neon, Qdrant Cloud and R2 configured; no local storage
- [ ] `BACKEND_URL` set in Vercel; app reachable only over HTTPS
- [ ] `GEMINI_API_KEY` set; prices configured for cost estimates
- [ ] One backend instance (in-process rate limiter, BM25 cache and background tasks). Scaling out requires Redis-backed
      rate limiting and a task queue
- [ ] GitHub tokens are fine-grained, limited to selected repositories, read-only unless issue creation is needed
- [ ] API tokens for MCP are read-only by default and have an expiry

## Health checks

| Endpoint | Meaning | Use |
| --- | --- | --- |
| `GET /health` | process is up | Render health check, Docker `HEALTHCHECK` |
| `GET /health/ready` | database and Qdrant reachable (200), otherwise 503 with details; also reports whether the LLM is configured | monitoring, pre-demo check |

## Logging

The backend writes one JSON object per line to stdout (`ts`, `level`, `logger`, `msg`, extra fields), which Render's log
viewer and any log drain can parse. Keys named like `password`, `token`, `api_key`, `authorization` or `secret` are
redacted, and request bodies are never logged. Audit events (`nexusai.audit`) are logged and stored in `audit_logs`.

## Monitoring

- **In-app:** Evaluation & Monitoring shows LLM calls, tokens, estimated cost, latency (average and p95), grounded-answer
  rate, tool executions, agent runs and feedback, all computed from stored rows.
- **Langfuse (optional):** `uv sync --extra observability`, set `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`,
  `LANGFUSE_HOST`. Each LLM call is mirrored as a generation with model, token usage, latency and status. Prompt and
  document text are deliberately not exported. (This export path is implemented but was not exercised against a live
  Langfuse project during development.)
- **Uptime:** point an uptime monitor at `/health/ready`.

## Updating

Push to the main branch: Vercel and Render redeploy automatically; migrations run on backend start. After changing the
embedding model, set a new `QDRANT_COLLECTION` and use Knowledge Base → Rebuild index.
