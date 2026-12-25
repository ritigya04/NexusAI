# One-time local setup on Windows (PowerShell 5.1 or 7). Run from the repository root:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
# Requires: Git, Node.js 22+ LTS, uv, Docker Desktop (running). Safe to run again: existing .env files are kept.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Require($name, $hint) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "$name not found. $hint" }
}

# $ErrorActionPreference does not stop on a failing external program, so check every exit code.
function Run($what, [scriptblock]$cmd) {
    & $cmd
    if ($LASTEXITCODE -ne 0) {
        Write-Host "`nSetup stopped: $what failed (exit code $LASTEXITCODE). Fix the error above and run this script again." -ForegroundColor Red
        exit 1
    }
}

Require "uv" "Install: powershell -ExecutionPolicy ByPass -c `"irm https://astral.sh/uv/install.ps1 | iex`""
Require "node" "Install Node.js LTS from https://nodejs.org"
Require "docker" "Install Docker Desktop from https://www.docker.com/products/docker-desktop"

Write-Host "1/5 Environment files" -ForegroundColor Cyan
if (-not (Test-Path "backend\.env")) {
    Copy-Item "backend\.env.example" "backend\.env"
    $jwt = uv run --project backend python -c "import secrets; print(secrets.token_urlsafe(48))"
    if ($LASTEXITCODE -ne 0) { Write-Host "Could not run Python through uv." -ForegroundColor Red; exit 1 }
    $fernet = uv run --project backend python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    (Get-Content "backend\.env") `
        -replace "^JWT_SECRET=.*", "JWT_SECRET=$jwt" `
        -replace "^ENCRYPTION_KEY=.*", "ENCRYPTION_KEY=$fernet" | Set-Content -Encoding ascii "backend\.env"
    Write-Host "   created backend\.env with fresh secrets. Add GEMINI_API_KEY before using the assistant."
} else {
    Write-Host "   backend\.env already exists, keeping it."
}
if (-not (Test-Path "frontend\.env.local")) { Copy-Item "frontend\.env.example" "frontend\.env.local" }
if (-not (Test-Path "mcp-server\.env")) { Copy-Item "mcp-server\.env.example" "mcp-server\.env" }
if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env" }

Write-Host "2/5 Python dependencies (backend, mcp-server)" -ForegroundColor Cyan
Run "Backend dependency install" { uv sync --project backend }
Run "MCP server dependency install" { uv sync --project mcp-server }

Write-Host "3/5 Frontend dependencies" -ForegroundColor Cyan
Push-Location frontend
Run "Frontend dependency install (npm ci)" { npm ci --no-audit --no-fund }
Pop-Location

Write-Host "4/5 PostgreSQL and Qdrant containers" -ForegroundColor Cyan
docker info --format "{{.ServerVersion}}" *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Docker is not running. Start Docker Desktop, wait for 'Engine running', then run this script again." -ForegroundColor Red
    exit 1
}
Run "Starting PostgreSQL and Qdrant (docker compose)" { docker compose up -d postgres qdrant }
Write-Host "   waiting for PostgreSQL to accept connections..."
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
    docker compose exec -T postgres pg_isready -U nexus -d nexusai *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 2
}
if (-not $ready) { Write-Host "PostgreSQL did not become ready in 60 seconds. Check: docker compose logs postgres" -ForegroundColor Red; exit 1 }

Write-Host "5/5 Database migrations" -ForegroundColor Cyan
Push-Location backend
Run "Database migrations (alembic upgrade head)" { uv run alembic upgrade head }
Pop-Location

Write-Host "`nSetup complete. Start the app with scripts\start-backend.ps1 and scripts\start-frontend.ps1" -ForegroundColor Green
