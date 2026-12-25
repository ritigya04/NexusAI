# Runs every automated check: backend lint + tests, MCP lint + tests, frontend types, lint, tests, build.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Step($title, $dir, [scriptblock]$cmd) {
    Write-Host "`n== $title" -ForegroundColor Cyan
    Push-Location (Join-Path $root $dir)
    try { & $cmd; if ($LASTEXITCODE -ne 0) { throw "$title failed" } } finally { Pop-Location }
}

Step "Backend lint" "backend" { uv run ruff check app tests }
Step "Backend tests" "backend" { uv run pytest }
Step "MCP server lint" "mcp-server" { uv run ruff check . }
Step "MCP server tests" "mcp-server" { uv run pytest }
Step "Frontend type check" "frontend" { npm run typecheck }
Step "Frontend lint" "frontend" { npm run lint }
Step "Frontend tests" "frontend" { npm test }
Step "Frontend build" "frontend" { npm run build }
Write-Host "`nAll checks passed." -ForegroundColor Green
