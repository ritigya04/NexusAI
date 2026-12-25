"""Entry point.

    uv run python -m nexus_mcp --transport stdio            # local clients that spawn the server
    uv run python -m nexus_mcp --transport streamable-http  # network clients, http://127.0.0.1:8765/mcp
"""

import argparse
import hmac
import logging

import anyio
import uvicorn

from nexus_mcp.backend import Backend
from nexus_mcp.config import Settings
from nexus_mcp.server import build_server


class BearerAuth:
    """Minimal ASGI guard for the HTTP transport: clients must send the shared MCP_SERVER_TOKEN."""

    def __init__(self, app, token: str) -> None:
        self.app, self.token = app, token.encode()

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http":
            headers = dict(scope.get("headers") or [])
            supplied = headers.get(b"authorization", b"")
            if not hmac.compare_digest(supplied, b"Bearer " + self.token):
                await send({"type": "http.response.start", "status": 401,
                            "headers": [(b"content-type", b"application/json"),
                                        (b"www-authenticate", b"Bearer")]})
                await send({"type": "http.response.body", "body": b'{"error":"unauthorized"}'})
                return
        await self.app(scope, receive, send)


def main() -> None:
    parser = argparse.ArgumentParser(description="NexusAI MCP server")
    parser.add_argument("--transport", choices=["stdio", "streamable-http"], default="stdio")
    args = parser.parse_args()
    logging.getLogger("httpx").setLevel(logging.WARNING)  # keep STDIO clients' stderr quiet
    settings = Settings()
    server = build_server(Backend(settings))
    if args.transport == "stdio":
        server.run("stdio")
        return
    app = server.streamable_http_app(host=settings.mcp_host)
    if settings.mcp_server_token:
        app = BearerAuth(app, settings.mcp_server_token)
    elif settings.mcp_host not in ("127.0.0.1", "localhost"):
        raise SystemExit("Refusing to expose the MCP HTTP transport without MCP_SERVER_TOKEN")
    config = uvicorn.Config(app, host=settings.mcp_host, port=settings.mcp_port, log_level="info")
    anyio.run(uvicorn.Server(config).serve)


if __name__ == "__main__":
    main()
