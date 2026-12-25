# Starts the Next.js dev server on http://localhost:3000 (expects the backend on :8000).
$ErrorActionPreference = "Stop"
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) "frontend")
npm run dev
