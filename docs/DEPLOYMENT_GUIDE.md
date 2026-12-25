# Deployment guide (free, no card)

```mermaid
flowchart LR
  U[Visitors] --> W["Cloudflare Worker<br/>nexusai.&lt;you&gt;.workers.dev<br/>Next.js (OpenNext)"]
  W -->|"/api/v1 + visitor IP/country<br/>signed with PROXY_SHARED_SECRET"| R[Render free: FastAPI Docker]
  W -. "cron every 10 min: /health<br/>daily: /health/ready" .-> R
  R --> N[(Neon PostgreSQL<br/>data + uploaded files)]
  R --> Q[(Qdrant Cloud free)]
  R --> G[Gemini API<br/>answers + embeddings]
  R --> B[Brevo API<br/>reset links, sign-in codes]
  R --> GH[GitHub API]
```

| Service | Free plan (checked December 2026; limits change) | How NexusAI fits it |
| --- | --- | --- |
| Cloudflare Workers | Worker up to 3 MiB compressed; cron triggers included | the built Worker is about 1.7 MiB compressed; two cron triggers keep the backend awake |
| Render web service | 512 MB RAM, 0.1 CPU, sleeps after 15 idle minutes (about a minute to wake), 750 instance hours a month, disk wiped on restart, SMTP ports blocked | Gemini embeddings instead of a local model, no reranker, image without ONNX Runtime (measured peak about 300 MB); files stored in PostgreSQL; email over HTTPS; pinged every 10 minutes |
| Neon PostgreSQL | 1 GB storage and 100 CU-hours per project per month, scales to zero after 5 idle minutes | the 10-minute ping does **not** touch the database, so Neon still sleeps; uploads capped at 8 MB |
| Qdrant Cloud | 1 node, 1 GB RAM, 4 GB disk; suspended after 1 week unused, deleted 4 weeks later | the daily `/health/ready` ping touches it |
| Gemini API | free tier, rate-limited per minute and per day | embedding retries back off on 429; big uploads index more slowly |
| Brevo | 300 emails a day, no card; can send from a verified Gmail address | only reset links and sign-in codes are sent |

Render's 750 free hours cover one service running all month (31 × 24 = 744). Don't keep a second free Render service
awake in the same workspace, or both will be suspended before the month ends.

Realistic cost: $0. What you give up: the reranker (answers are a little less precise than locally), a minute's wait if
the backend restarts, and emails from a Gmail sender that some inboxes file as spam.

---

## 0. Before you start

You need accounts on GitHub (your `ritigya04/NexusAI` repo), Cloudflare (the one from FormReady), Render, Neon,
Qdrant Cloud and Brevo, plus your Gemini API key from AI Studio. None of them asks for a card on the free plan.

Generate two secrets on your PC (PowerShell, in `C:\dev\nexusai\backend`) and keep them in a password manager:

```powershell
# ENCRYPTION_KEY (encrypts GitHub tokens; keep a copy, changing it later disconnects GitHub)
uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
# PROXY_SHARED_SECRET (goes on Render AND on the Worker, same value)
uv run python -c "import secrets; print(secrets.token_urlsafe(36))"
```

Never put these values in a file that is committed.

## 1. Database: Neon

1. https://neon.tech → sign up → **Create project**. Region: **AWS Asia Pacific (Singapore)**, close to Render's
   Singapore region.
2. **Connect** → copy the connection string. It looks like
   `postgresql://USER:PASSWORD@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`.
3. Change the start to `postgresql+psycopg://` (keep everything else). That is your `DATABASE_URL`.

Tables are created automatically when the backend starts (`alembic upgrade head`).

## 2. Vectors: Qdrant Cloud

1. https://cloud.qdrant.io → **Create cluster** → **Free** → a region near Singapore if offered.
2. Open the cluster → **API Keys** → create one. Copy the key (`QDRANT_API_KEY`) and the cluster URL, and add
   `:6333` at the end: `https://xxxx.aws.cloud.qdrant.io:6333` (`QDRANT_URL`).

## 3. Email: Brevo

1. https://www.brevo.com → sign up (free plan). Brevo may ask a few profile questions before sending is enabled.
2. **Senders, domains & IPs → Senders → Add a sender**: name `NexusAI`, email = your Gmail address. Open the
   verification email Brevo sends to that inbox and confirm. This address is your `EMAIL_FROM_ADDRESS`.
3. **SMTP & API → API keys → Generate a new API key**. Copy it (`BREVO_API_KEY`). Use the **API key**, not the SMTP
   key: Render's free plan blocks SMTP.

Emails sent from a Gmail address through Brevo can land in spam, because the message doesn't come from Gmail's own
servers. Tell testers to check spam. A domain of your own (a few hundred rupees a year) fixes this later.

## 4. Backend: Render

1. Push the latest code to GitHub first.
2. https://render.com → **New → Blueprint** → connect GitHub → pick `NexusAI` → blueprint path
   `infrastructure/render.yaml`.
3. Render lists the variables marked `sync: false`. Fill them in:

   | Variable | Value |
   | --- | --- |
   | `OWNER_EMAILS` | the email you will sign in with (only this account sees Insights) |
   | `PROXY_SHARED_SECRET` | the secret from step 0 |
   | `ENCRYPTION_KEY` | the Fernet key from step 0 |
   | `DATABASE_URL` | step 1 |
   | `QDRANT_URL`, `QDRANT_API_KEY` | step 2 |
   | `GEMINI_API_KEY` | your AI Studio key |
   | `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS` | step 3 |

   The blueprint already sets the free-plan choices: `EMBEDDING_PROVIDER=gemini`, `EMBEDDING_DIM=768`,
   `QDRANT_COLLECTION=nexus_chunks_gemini768`, `RERANKER=none`, `LOCAL_MODELS=false`, `STORAGE_BACKEND=database`,
   `MAX_UPLOAD_MB=8`, `EMAIL_PROVIDER=brevo`, and a generated `JWT_SECRET`.
4. **Apply**. The first build takes several minutes. Your backend URL is shown at the top, for example
   `https://nexusai-backend.onrender.com` (Render may add letters if the name is taken).
5. Check it: open `https://<backend>/health` → `{"status":"ok"}`, and `https://<backend>/health/ready` → `database`
   and `qdrant` both `ok`, `llm` `configured`.

If the blueprint picks a different Worker URL than yours, change `FRONTEND_ORIGIN` and `CORS_ORIGINS` in Render →
your service → **Environment** after step 5 (the service redeploys by itself).

## 5. Frontend: Cloudflare Worker

First, in `frontend/wrangler.jsonc`, set `BACKEND_URL` to your Render URL from step 4 (no trailing slash), then commit
and push:

```powershell
cd C:\dev\nexusai
git add frontend/wrangler.jsonc
git commit -m "Point the Worker at the Render backend"
git push
```

### 5A. Deploy from GitHub (recommended, builds on Cloudflare's Linux machines)

1. Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → connect GitHub → pick `NexusAI`.
2. Settings:

   | Field | Value |
   | --- | --- |
   | Project name | `nexusai` (must match `name` in `wrangler.jsonc`) |
   | Root directory (Advanced settings, "Path") | `frontend` |
   | Build command | `npx opennextjs-cloudflare build` |
   | Deploy command | `npx opennextjs-cloudflare deploy` |

3. **Deploy**. After the first deploy, open the Worker → **Settings → Variables and secrets → Add** → type
   **Secret**, name `PROXY_SHARED_SECRET`, value = the secret from step 0 → **Deploy**.
4. Your site is at `https://nexusai.<your-subdomain>.workers.dev` (for you, likely
   `https://nexusai.ritigya04.workers.dev`). Every push to `main` now rebuilds and redeploys it.

### 5B. Deploy from your PC (alternative)

```powershell
cd C:\dev\nexusai\frontend
npx wrangler login
npx wrangler secret put PROXY_SHARED_SECRET     # paste the secret from step 0
npm run cf:deploy
```

The OpenNext build is best supported on Linux and macOS. If it fails on Windows, use 5A or run it inside WSL.

## 5C. Bot check on sign-up: Cloudflare Turnstile

1. Cloudflare dashboard → **Turnstile** (under Application security / Protect your domains) → **Add widget**.
2. Widget name `NexusAI sign-up`. **Hostnames**: `nexusai.<your-subdomain>.workers.dev` (add `localhost` too if you
   want to test it on your PC). Widget mode **Managed**. No pre-clearance.
3. Create it, then copy the **Site Key** and the **Secret Key**.
4. Render → nexusai-backend → **Environment** → add `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` → save (the
   backend redeploys). Nothing to change on the Worker: the sign-up page reads the public site key from the backend.

Without these two keys sign-up still works, just without the bot check. Sign-up email verification, the
temporary-email block and the hourly limit are on by default.

## 6. Check everything

1. Open the Worker URL → **Create a workspace** with the email you put in `OWNER_EMAILS`. The Turnstile box shows
   "Success", then a 6-digit code arrives by email (check spam); enter it to create the account. A sign-up with a
   `@mailinator.com` address is refused.
2. Sidebar → **Owner → Insights** appears only for that account. Open it in a private window without signing in: you
   should not see any Insights link, and `/owner/insights` shows the 404 page.
3. Sign out → **Forgot password?** → the email arrives (check spam) → set a new password → you are signed out
   everywhere and can sign in with the new one.
4. Sign in → **Email code** tab → the 6-digit code arrives → sign in.
5. Upload a small Markdown file and ask a question about it.
6. Cloudflare → Worker → **Settings → Trigger events**: two cron triggers (`*/10 * * * *` and `17 3 * * *`).
   **Logs** (Observability) show `keep-alive /health: 200` every 10 minutes.
7. Visit the site from your phone, wait a minute, refresh Insights: your phone's OS, country and referrer appear (your
   own owner visits are never counted, so use a signed-out browser).

## Keeping it running

- **Updates:** push to `main`. Render and Cloudflare both rebuild automatically; migrations run on backend start.
- **Qdrant:** the daily ping keeps the free cluster active. If it was deleted anyway, Knowledge Base → **Rebuild
  index** recreates every vector from PostgreSQL.
- **Changing embeddings** (for example back to the local model on a paid instance): set a new `QDRANT_COLLECTION`,
  redeploy, then **Rebuild index**.
- **Larger instance later:** on Render Starter or bigger, set `LOCAL_MODELS=true`, `EMBEDDING_PROVIDER=fastembed`,
  `EMBEDDING_DIM=384`, `RERANKER=cross-encoder`, a new `QDRANT_COLLECTION`, then Rebuild index.
- **Own domain later:** add it to the Worker (Settings → Domains & Routes), update `FRONTEND_ORIGIN` and
  `CORS_ORIGINS`, and verify the domain in Brevo (or switch to `EMAIL_PROVIDER=resend`) for better email delivery.

## Production configuration checklist

- [ ] `ENVIRONMENT=production`, generated `JWT_SECRET`, backed-up `ENCRYPTION_KEY`, `COOKIE_SECURE=true`
      (the backend refuses to start without them)
- [ ] The same `PROXY_SHARED_SECRET` on Render and on the Worker (32+ characters)
- [ ] `FRONTEND_ORIGIN` and `CORS_ORIGINS` are the Worker URL
- [ ] `OWNER_EMAILS` set to your own email only
- [ ] Brevo sender verified; a test reset email arrived
- [ ] `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` from the same widget, whose hostnames include the Worker URL
- [ ] `BACKEND_URL` in `frontend/wrangler.jsonc` is the Render URL
- [ ] One backend instance (the rate limiter, BM25 cache and background tasks live in the process)
- [ ] GitHub tokens are fine-grained and read-only unless issue creation is needed

## Health checks

| Endpoint | Meaning | Used by |
| --- | --- | --- |
| `GET /health` | the process is up (no database query, so Neon can sleep) | Render health check, Docker, the 10-minute cron |
| `GET /health/ready` | PostgreSQL and Qdrant reachable (200) or 503 with details; also whether the LLM is configured | the daily cron, a pre-demo check |

## Logging and monitoring

- The backend writes one JSON object per line to stdout; Render's log viewer parses it. Keys like `password`,
  `token`, `api_key`, `secret` are redacted, request bodies are never logged, and email bodies (which contain links and
  codes) are never logged in production.
- The Worker's logs (Observability) show requests and the keep-alive results.
- In-app: Evaluation & Monitoring (per workspace) and Owner → Insights (whole platform).

## MCP server

Run it on your PC with STDIO for Claude Desktop, pointing at the deployed backend: `NEXUS_API_URL=https://<backend>`
and an API token created in Settings. Hosting it as a second free Render service is possible but would share the 750
free hours (see above).

## Alternatives

- **Vercel for the frontend** still works through the `/api/v1` rewrite in `next.config.ts`, but Vercel does not send
  the signed visitor headers, so per-visitor rate limits and Insights countries see Vercel's addresses instead.
- **Cloudflare R2 for files** (`STORAGE_BACKEND=s3`) needs a payment method on the Cloudflare account.
