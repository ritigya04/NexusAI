"""Request guards that run before routing: body size limits, a per-IP flood ceiling and security headers.

They are plain ASGI middleware, so an oversized or flooding request is rejected before FastAPI parses
the body or opens a database session.
"""

import json
import math

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import get_settings
from app.core.errors import RateLimitError
from app.core.rate_limit import rate_limiter


def _peer_ip(scope: Scope) -> str:
    """Same rules as deps._client_ip, from the raw ASGI scope."""
    from app.api.deps import _is_private

    client = scope.get("client")
    peer = client[0] if client else "unknown"
    headers = dict(scope.get("headers") or [])
    forwarded = headers.get(b"x-forwarded-for", b"").decode("latin-1")
    if not forwarded or not _is_private(peer):
        return peer
    hops = [h.strip() for h in forwarded.split(",") if h.strip()]
    for hop in reversed(hops):
        if not _is_private(hop):
            return hop
    return hops[0] if hops else peer


async def _reject(send: Send, status: int, code: str, message: str, headers: dict[str, str] | None = None) -> None:
    body = json.dumps({"error": {"code": code, "message": message, "details": None}}).encode()
    raw = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
    raw += [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    await send({"type": "http.response.start", "status": status, "headers": raw})
    await send({"type": "http.response.body", "body": body})


class RequestGuardMiddleware:
    """Rejects bodies over the limit (413) and IPs over the global request ceiling (429).

    The size check uses Content-Length when present and also counts streamed bytes, so a chunked upload
    without a Content-Length header cannot slip past it.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        s = get_settings()
        path: str = scope.get("path", "")
        if path.startswith(s.api_prefix):
            try:
                rate_limiter.check(f"global:{_peer_ip(scope)}", s.rate_limit_global_per_min)
            except RateLimitError as exc:
                await _reject(send, 429, "rate_limited", exc.message, {"Retry-After": str(exc.retry_after)})
                return

        is_upload = scope.get("method") == "POST" and path.rstrip("/") == f"{s.api_prefix}/documents"
        # Uploads may be up to max_upload_mb plus multipart framing; everything else is JSON.
        limit = (s.max_upload_mb * 1024 + 256) * 1024 if is_upload else s.max_json_body_kb * 1024
        headers = dict(scope.get("headers") or [])
        declared = headers.get(b"content-length")
        if declared is not None:
            try:
                if int(declared) > limit:
                    await _reject(send, 413, "payload_too_large", _too_large(limit))
                    return
            except ValueError:
                await _reject(send, 400, "bad_request", "Invalid Content-Length header")
                return

        received = 0
        response_started = False

        async def counted_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, counted_receive, tracking_send)
        except _BodyTooLarge:
            if not response_started:
                await _reject(send, 413, "payload_too_large", _too_large(limit))


class _BodyTooLarge(Exception):
    pass


def _too_large(limit: int) -> str:
    return f"Request body is larger than the {math.ceil(limit / 1024 / 1024)} MB limit"


API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"


class SecurityHeadersMiddleware:
    """Adds security headers to every response. API responses are JSON, so their CSP forbids everything;
    the interactive docs pages (development only) are left without CSP because they load Swagger assets."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        s = get_settings()
        path: str = scope.get("path", "")
        docs = path in ("/docs", "/redoc", "/openapi.json") or path.startswith("/docs/")

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                existing = {k.lower() for k, _ in message.get("headers", [])}
                extra = {
                    b"x-content-type-options": b"nosniff",
                    b"x-frame-options": b"DENY",
                    b"referrer-policy": b"strict-origin-when-cross-origin",
                    b"permissions-policy": b"camera=(), microphone=(), geolocation=()",
                    b"cross-origin-opener-policy": b"same-origin",
                }
                if not docs:
                    extra[b"content-security-policy"] = API_CSP.encode()
                if s.environment == "production":
                    extra[b"strict-transport-security"] = b"max-age=31536000; includeSubDomains"
                added = [(k, v) for k, v in extra.items() if k not in existing]
                message["headers"] = list(message.get("headers", [])) + added
            await send(message)

        await self.app(scope, receive, send_with_headers)
