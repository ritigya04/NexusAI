# MCP guide

## MCP fundamentals

The **Model Context Protocol** is an open protocol that lets AI applications use external tools and data through one
standard interface instead of a custom integration per application. It uses JSON-RPC 2.0 messages.

| Role | In NexusAI's case |
| --- | --- |
| **Host**: the AI application the user works in | Claude Desktop, an IDE, any MCP-capable agent |
| **Client**: a connection the host opens to one server | created by the host per configured server |
| **Server**: exposes capabilities | `mcp-server/` (`nexus_mcp`) |

A server offers three kinds of capabilities:

- **Tools**: functions the model may call, each with a name, description and JSON Schema for its arguments
  (model-controlled).
- **Resources**: read-only data addressed by URI that the host can attach as context (application-controlled).
- **Prompts**: reusable prompt templates the user can pick (user-controlled).

How a tool gets called: the client sends `initialize`, then `tools/list`; the host gives the tool schemas to its
model; when the model decides to use one, the host sends `tools/call` with JSON arguments; the server validates them,
runs the tool, and returns content (text and, in MCP SDK 2, structured JSON).

## Architecture

```mermaid
flowchart LR
  H[MCP host] -->|STDIO or Streamable HTTP| S[nexus_mcp server]
  S -->|HTTPS + Bearer nxs_ token| B[NexusAI backend /api/v1]
  B --> D[(PostgreSQL, Qdrant, GitHub)]
```

The MCP server is a thin adapter with **no database access and no authorization logic**. Every tool call becomes a
backend API call with the user's API token. The backend resolves the token to exactly one user and one organization
and applies the same tenant filters and role checks as the web UI. Tool schemas deliberately have no
`organization_id` or `user_id` argument, so the model cannot ask for another tenant's data. Every call made with a
token is recorded in `tool_executions` (source `mcp`) and visible in the Agent Center.

Built with the official Python SDK 2.x. In SDK 2, `FastMCP` was renamed to `MCPServer`
(`from mcp.server.mcpserver import MCPServer`).

## Server setup

```powershell
cd C:\dev\nexusai\mcp-server
uv sync
copy .env.example .env    # set NEXUS_API_URL and NEXUS_API_TOKEN
```

1. In NexusAI: Settings → API tokens → Create token. Choose **Read only** unless the client should create GitHub
   issues (then **Read and write**; requires the member role).
2. Paste the `nxs_…` value into `.env` as `NEXUS_API_TOKEN`. It is shown once.

## Transports

| Transport | Start | When |
| --- | --- | --- |
| STDIO | `uv run python -m nexus_mcp --transport stdio` | the host launches the server as a subprocess (Claude Desktop, most IDEs) |
| Streamable HTTP | `uv run python -m nexus_mcp --transport streamable-http` → `http://127.0.0.1:8765/mcp` | network clients, remote deployment |

Streamable HTTP binds to `127.0.0.1` by default. To expose it (`MCP_HOST=0.0.0.0`), set `MCP_SERVER_TOKEN`; clients must
then send `Authorization: Bearer <MCP_SERVER_TOKEN>`. The server refuses to start on a non-local host without it.
Put it behind HTTPS in production.

## Available tools

| Tool | Arguments | Backend endpoint | Read-only |
| --- | --- | --- | --- |
| `search_knowledge_base` | `query` (1–1000 chars), `top_k` (1–20, default 6) | `POST /search` | yes |
| `search_incidents` | `query` (3–4000), `limit` (1–20) | `POST /incidents/similar` | yes |
| `get_deployment_logs` | `incident_id` | `GET /incidents/{id}/logs` (last 50,000 chars) | yes |
| `search_github_code` | `repo` (`owner/name`), `query` | `GET /github/by-name/search` | yes |
| `get_file_content` | `repo`, `path`, `ref?` | `GET /github/by-name/file` (≤1 MB text) | yes |
| `get_commit_details` | `repo`, `sha` | `GET /github/by-name/commit` | yes |
| `list_github_issues` | `repo`, `state` (`open`/`closed`/`all`) | `GET /github/by-name/issues` | yes |
| `create_github_issue` | `repo`, `title`, `body?`, `labels?`, `confirm` (default false) | `POST /github/by-name/issues` | **no** |

Notes:
- `repo` must match `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$` **and** be connected to the organization in NexusAI;
  otherwise the tool returns `repository_not_tracked`.
- "Deployment logs" are the logs attached to incidents. NexusAI does not pull logs from a CI system.
- Tools carry MCP annotations (`read_only_hint`, `destructive_hint`, `open_world_hint`) so hosts can decide whether
  to ask the user before running them.

### Tool schema example

```json
{
  "name": "get_file_content",
  "description": "Read a text file (up to 1 MB) from a connected GitHub repository.",
  "input_schema": {
    "type": "object",
    "properties": {
      "repo": {"type": "string", "pattern": "^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$",
               "description": "Repository as 'owner/name'. It must be connected in NexusAI."},
      "path": {"type": "string", "minLength": 1, "maxLength": 500, "description": "File path inside the repository"},
      "ref":  {"anyOf": [{"type": "string"}, {"type": "null"}], "default": null,
               "description": "Branch, tag or commit; default branch if omitted"}
    },
    "required": ["repo", "path"]
  },
  "annotations": {"read_only_hint": true, "open_world_hint": true}
}
```

### Confirmation for external actions

`create_github_issue` is two-step. Called with `confirm=false` it returns a preview and does not contact the backend:

```json
{"status": "confirmation_required",
 "preview": {"repo": "acme/checkout", "title": "Increase DB pool size", "body": "…", "labels": []},
 "next_step": "Show this preview to the user. If they approve, call again with confirm=true."}
```

With `confirm=true` the backend still requires the token's `write` scope and the member role, records the call in
`tool_executions` and an `audit_logs` entry, and creates the issue.

## Resources and prompts

| Kind | Name | Content |
| --- | --- | --- |
| Resource | `nexus://documents` | documents with type, status and chunk count |
| Resource | `nexus://incidents/recent` | 20 most recent incidents |
| Prompt | `investigate_incident(incident_id)` | guided investigation: logs → similar incidents → docs → facts/hypotheses/actions |
| Prompt | `answer_from_docs(question)` | answer strictly from the knowledge base with citations |

## Authentication summary

| Hop | Mechanism |
| --- | --- |
| Host → MCP server (STDIO) | process boundary; the server runs as your user |
| Host → MCP server (HTTP) | optional shared bearer secret `MCP_SERVER_TOKEN` (required when not on localhost) |
| MCP server → backend | NexusAI API token (`read` or `read`+`write`), revocable in Settings, expires (30/90/365 days) |

## Connecting an MCP client

### Claude Desktop (STDIO)

Edit `%APPDATA%\Claude\claude_desktop_config.json` (Claude Desktop → Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "nexusai": {
      "command": "uv",
      "args": ["run", "--directory", "C:\\dev\\nexusai\\mcp-server", "python", "-m", "nexus_mcp", "--transport", "stdio"],
      "env": {
        "NEXUS_API_URL": "http://localhost:8000",
        "NEXUS_API_TOKEN": "nxs_your_token"
      }
    }
  }
}
```

Restart Claude Desktop; the NexusAI tools appear in the tools menu. If `uv` is not found, use its full path
(`where.exe uv`).

### Streamable HTTP clients

Start with `--transport streamable-http` and point the client at `http://127.0.0.1:8765/mcp`. If `MCP_SERVER_TOKEN`
is set, configure the client to send `Authorization: Bearer <token>`.

### MCP Inspector (testing)

```powershell
npx @modelcontextprotocol/inspector
```

Choose "Streamable HTTP", URL `http://127.0.0.1:8765/mcp`, connect, open Tools, run `search_knowledge_base`.

### Python client example

```python
import asyncio
from mcp.client.client import Client

async def main():
    async with Client("http://127.0.0.1:8765/mcp") as client:
        tools = await client.list_tools()
        print([t.name for t in tools.tools])
        result = await client.call_tool("search_knowledge_base", {"query": "PAY_TIMEOUT_504 retry", "top_k": 3})
        print(result.structured_content)

asyncio.run(main())
```

## Example tool invocation

Request (JSON-RPC, as sent by the client):

```json
{"jsonrpc": "2.0", "id": 7, "method": "tools/call",
 "params": {"name": "search_incidents", "arguments": {"query": "QueuePool limit reached checkout 503", "limit": 3}}}
```

Response:

```json
{"jsonrpc": "2.0", "id": 7, "result": {
  "content": [{"type": "text", "text": "{\"id\":\"a1…\",\"title\":\"Checkout pool timeouts during campaign\",\"status\":\"resolved\",…}"}],
  "structuredContent": {"result": [{"id": "a1…", "title": "Checkout pool timeouts during campaign", "status": "resolved",
                                    "severity": "sev2", "category": "database",
                                    "resolution": "Raised DB_POOL_SIZE from 10 to 30 and restarted checkout, per the database runbook.",
                                    "score": 0.83, "created_at": "2026-12-18T14:10:00Z"}]},
  "isError": false}}
```

Errors (backend 4xx/5xx, validation failures) come back as `isError: true` with a message such as
`Repository 'acme/checkout' is not connected to this organization (code: repository_not_tracked)`.

## Tests

`mcp-server/tests/test_server.py` runs every tool, both resources and both prompts against a mocked backend and checks
schemas, argument validation, the confirmation flow and error mapping. Both transports were also exercised end to end
against a running backend during development (HTTP with and without the shared secret, and STDIO).
