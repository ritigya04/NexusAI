"""HTTP client for the NexusAI backend.

The MCP server holds no data and makes no authorization decisions of its own. It forwards each tool call to
the backend with a NexusAI API token. The backend resolves that token to one user in one organization and
applies the same tenant isolation and role checks as the web app. Tool arguments never carry an
organization or user id, so a model cannot ask for another tenant's data.
"""

from typing import Any

import httpx
from mcp.server.mcpserver.exceptions import ToolError

from nexus_mcp.config import Settings


class Backend:
    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None) -> None:
        if not settings.nexus_api_token:
            raise RuntimeError("NEXUS_API_TOKEN is not set. Create one in NexusAI > Settings > API tokens.")
        self._client = httpx.Client(
            base_url=settings.nexus_api_url.rstrip("/") + "/api/v1", timeout=settings.request_timeout,
            transport=transport,
            headers={"Authorization": f"Bearer {settings.nexus_api_token}", "User-Agent": "nexusai-mcp/0.1"},
        )

    def request(self, method: str, path: str, **kwargs: Any) -> Any:
        try:
            resp = self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise ToolError(f"NexusAI backend is unreachable ({type(exc).__name__})") from exc
        if resp.status_code >= 400:
            try:
                err = resp.json()["error"]
                message, code, details = err["message"], err["code"], err.get("details")
            except (ValueError, KeyError, TypeError):
                message, code, details = resp.text[:300], f"http_{resp.status_code}", None
            raise BackendError(message, code, resp.status_code, details)
        return resp.json() if resp.content else None

    def get(self, path: str, /, **params: Any) -> Any:
        return self.request("GET", path, params={k: v for k, v in params.items() if v is not None})

    def post(self, path: str, body: dict, /, **params: Any) -> Any:
        return self.request("POST", path, json=body, params={k: v for k, v in params.items() if v is not None})


class BackendError(ToolError):
    def __init__(self, message: str, code: str, status: int, details: Any = None) -> None:
        super().__init__(f"{message} (code: {code})")
        self.code, self.status, self.details = code, status, details
