# Setup guide (Windows)

All commands are PowerShell. They work in Windows PowerShell 5.1 and PowerShell 7. macOS/Linux users can run the
same `uv`, `npm` and `docker` commands in a normal shell.

## 1. Required software

| Software | Version | Install | Verify |
| --- | --- | --- | --- |
| Git | 2.40+ | https://git-scm.com/download/win | `git --version` |
| Node.js | 22 LTS or newer (24 works) | https://nodejs.org | `node --version`, `npm --version` |
| uv | 0.8+ | `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 \| iex"` | `uv --version` |
| Python | 3.12 (installed by uv) | `uv python install 3.12` | `uv python list` |
| Docker Desktop | with WSL 2 backend | https://www.docker.com/products/docker-desktop | `docker run --rm hello-world` |
| VS Code (optional) | | https://code.visualstudio.com | `code --version` |

**Python:** you do not need to change your global Python. `backend/.python-version` and `mcp-server/.python-version`
pin 3.12, and `uv` creates an isolated `.venv` in each folder. AI libraries ship native wheels; 3.12 has the widest
support.

**Docker:** start Docker Desktop and wait for "Engine running" before any `docker compose` command.

## 2. Get the code

```powershell
mkdir C:\dev -Force
cd C:\dev
# Extract the ZIP here so the path is C:\dev\nexusai, or clone your repository:
# git clone https://github.com/<you>/nexusai.git
cd nexusai
```

Avoid OneDrive-synced folders (Desktop, Documents): OneDrive locks files inside `node_modules` and `.venv`.

## 3. Automated setup

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

It creates all `.env` files (with a fresh `JWT_SECRET` and `ENCRYPTION_KEY`), installs Python and Node dependencies,
starts PostgreSQL and Qdrant in Docker and applies migrations. Then set your Gemini key (step 6) and start the app
(step 9). The manual equivalent follows.

## 4. Dependency installation (manual)

```powershell
cd C:\dev\nexusai\backend
uv sync                      # creates backend\.venv with Python 3.12 and all packages
cd ..\mcp-server
uv sync
cd ..\frontend
npm ci                       # uses package-lock.json; .npmrc sets legacy-peer-deps (see TROUBLESHOOTING)
```

## 5. Environment variable configuration

```powershell
cd C:\dev\nexusai
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env.local
copy mcp-server\.env.example mcp-server\.env
```

Generate secrets and paste them into `backend\.env`:

```powershell
cd backend
uv run python -c "import secrets; print(secrets.token_urlsafe(48))"                               # JWT_SECRET
uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"  # ENCRYPTION_KEY
```

Keep a copy of `ENCRYPTION_KEY`: if it changes, stored GitHub tokens cannot be decrypted and GitHub must be reconnected.

## 6. External credentials

| Credential | Required | Where to get it | Where it goes |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes, for answers, query rewriting, agent reasoning, repository analysis, LLM judge | [Google AI Studio → Get API key](https://aistudio.google.com/apikey) | `backend\.env` |
| GitHub fine-grained token | Optional | GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens. Select repositories; permissions: Contents read, Metadata read, Issues read (write only for issue creation) | pasted in the app (GitHub Intelligence), stored encrypted |
| NexusAI API token | Only for MCP | NexusAI → Settings → API tokens | `mcp-server\.env` as `NEXUS_API_TOKEN` |
| Qdrant Cloud URL + key | Deployment only | https://cloud.qdrant.io | backend host env |
| Neon connection string | Deployment only | https://neon.tech | backend host env |
| Cloudflare R2 keys | Deployment only | Cloudflare dashboard → R2 → Manage API tokens | backend host env |
| Langfuse keys | Optional | https://cloud.langfuse.com | `backend\.env` (requires `uv sync --extra observability`) |

Without `GEMINI_API_KEY` the app still runs: uploads, search, incidents, log analysis and GitHub browsing work; chat
returns a clear `llm_not_configured` message; investigations produce an evidence-only report.

Free-tier caveat from Google's terms: free-tier prompts may be used to improve Google's products. Use sample or
public documents when testing on the free tier.

## 7. PostgreSQL and Qdrant

```powershell
cd C:\dev\nexusai
docker compose up -d postgres qdrant
docker compose ps                      # both "running"; postgres "healthy"
```

PostgreSQL listens on `localhost:5432` (user `nexus`, password `nexus`, database `nexusai`). Qdrant listens on
`localhost:6333`; its dashboard is http://localhost:6333/dashboard.

Apply migrations:

```powershell
cd backend
uv run alembic upgrade head
uv run alembic current                 # shows the head revision
```

The Qdrant collection is created automatically on first use.

## 8. Embedding models

The first upload downloads `BAAI/bge-small-en-v1.5` and the reranker (about 200 MB total) into `backend\data\models`.
To download them ahead of time:

```powershell
cd backend
uv run python -c "from fastembed import TextEmbedding; from fastembed.rerank.cross_encoder import TextCrossEncoder; TextEmbedding('BAAI/bge-small-en-v1.5', cache_dir='data/models'); TextCrossEncoder('Xenova/ms-marco-MiniLM-L-6-v2', cache_dir='data/models')"
```

## 9. Start the backend

```powershell
cd C:\dev\nexusai\backend
uv run uvicorn app.main:app --reload --port 8000
```

Check http://localhost:8000/health/ready: `database` and `qdrant` should be `ok`, `llm` should be `configured`.
API docs: http://localhost:8000/docs.

## 10. Start the frontend

```powershell
cd C:\dev\nexusai\frontend
npm run dev
```

Open http://localhost:3000, register, and you land on the dashboard.

## 11. Load sample data (optional)

```powershell
cd C:\dev\nexusai
uv run --project backend python evaluation\scripts\seed_demo.py --email you@example.com --password "YourPassword1"
uv run --project backend python evaluation\scripts\run_eval.py  --email you@example.com --password "YourPassword1"
```

## 12. Start the MCP server

1. In NexusAI open Settings → API tokens → Create token. Copy it.
2. Put it in `mcp-server\.env` as `NEXUS_API_TOKEN=nxs_…`.
3. Run one of:

```powershell
cd C:\dev\nexusai\mcp-server
uv run python -m nexus_mcp --transport streamable-http   # http://127.0.0.1:8765/mcp
uv run python -m nexus_mcp --transport stdio             # for clients that spawn the server
```

Connecting Claude Desktop and other clients: [MCP_GUIDE.md](MCP_GUIDE.md).

## 13. Run the tests

```powershell
cd C:\dev\nexusai
powershell -ExecutionPolicy Bypass -File scripts\test-all.ps1
```

Or individually:

```powershell
cd backend;    uv run ruff check app tests; uv run pytest
cd ..\mcp-server; uv run ruff check .; uv run pytest
cd ..\frontend; npm run typecheck; npm run lint; npm test; npm run build
```

Run the backend suite against the Docker PostgreSQL too (create the database first):

```powershell
docker compose exec postgres psql -U nexus -c "CREATE DATABASE nexus_test;"
cd backend
$env:TEST_DATABASE_URL = "postgresql+psycopg://nexus:nexus@localhost:5432/nexus_test"
uv run pytest
Remove-Item Env:TEST_DATABASE_URL
```

## 14. Everything in Docker instead

```powershell
cd C:\dev\nexusai
copy .env.example .env       # set GEMINI_API_KEY, JWT_SECRET, ENCRYPTION_KEY
docker compose up -d --build
```

The first build downloads the models into the image (a few minutes). Frontend http://localhost:3000, backend
http://localhost:8000.
