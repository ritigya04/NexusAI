# Starts the FastAPI backend with auto-reload on http://localhost:8000 (API docs at /docs).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

docker info --format "{{.ServerVersion}}" *> $null
if ($LASTEXITCODE -ne 0) { Write-Host "Docker is not running. Start Docker Desktop first." -ForegroundColor Red; exit 1 }

docker compose up -d postgres qdrant
if ($LASTEXITCODE -ne 0) { Write-Host "Could not start PostgreSQL and Qdrant (see the error above)." -ForegroundColor Red; exit 1 }

Set-Location backend
uv run alembic upgrade head
if ($LASTEXITCODE -ne 0) { Write-Host "Database migrations failed (see the error above)." -ForegroundColor Red; exit 1 }
uv run uvicorn app.main:app --reload --port 8000
