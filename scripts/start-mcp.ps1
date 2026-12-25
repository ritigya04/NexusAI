# Starts the MCP server with the Streamable HTTP transport on http://127.0.0.1:8765/mcp.
# Set NEXUS_API_TOKEN in mcp-server\.env first (NexusAI > Settings > API tokens).
$ErrorActionPreference = "Stop"
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) "mcp-server")
uv run python -m nexus_mcp --transport streamable-http
