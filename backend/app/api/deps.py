"""Request dependencies: database session, authenticated context, role checks.

Tenant isolation starts here. The organization a request acts on is derived only from the
server-side session (JWT cookie) or API token, never from request bodies, query strings or LLM output.
"""

import hmac
import ipaddress
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Annotated

import jwt
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AuthError, ForbiddenError
from app.core.security import API_TOKEN_PREFIX, decode_session_token, hash_api_token
from app.db.session import get_db
from app.models import ROLE_RANK, ApiToken, OrganizationMember, User

DB = Annotated[Session, Depends(get_db)]


@dataclass(frozen=True)
class AuthContext:
    user: User
    org_id: uuid.UUID
    role: str
    via: str = "session"  # session | token
    scopes: tuple[str, ...] = field(default_factory=lambda: ("read", "write"))
    token_id: uuid.UUID | None = None

    @property
    def user_id(self) -> uuid.UUID:
        return self.user.id

    def has_role(self, minimum: str) -> bool:
        return ROLE_RANK[self.role] >= ROLE_RANK[minimum]


def _is_private(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return ip.is_private or ip.is_loopback


def _client_ip(request: Request) -> str:
    """The caller's IP for rate limiting and audit logs.

    X-Forwarded-For is client-controlled: anyone can send "X-Forwarded-For: 1.2.3.4". It is honored only
    when the direct peer is a private or loopback address (our own proxy: the Next.js server, a load
    balancer), and then the right-most public address is used, because proxies append on the right and a
    client can only prepend on the left. A request arriving directly from the internet is keyed by its
    real socket address, so spoofing the header cannot dodge per-IP limits.
    """
    peer = request.client.host if request.client else "unknown"
    forwarded = request.headers.get("x-forwarded-for")
    if not forwarded or not _is_private(peer):
        return peer
    hops = [h.strip() for h in forwarded.split(",") if h.strip()]
    for hop in reversed(hops):
        if not _is_private(hop):
            return hop
    return hops[0] if hops else peer


def _from_trusted_proxy(request: Request) -> bool:
    """True when the request carries the shared secret of our own Cloudflare Worker.

    In production the browser talks to the Worker, which calls this backend from Cloudflare's network, so the
    socket address and X-Forwarded-For only show Cloudflare. The Worker therefore sends the visitor's IP and
    country in its own headers, signed with PROXY_SHARED_SECRET. Without the secret those headers are
    ignored, so calling the backend directly cannot spoof them.
    """
    secret = get_settings().proxy_shared_secret
    sent = request.headers.get("x-nexus-proxy-secret", "")
    return bool(secret) and hmac.compare_digest(sent.encode(), secret.encode())


def client_ip(request: Request) -> str:
    if _from_trusted_proxy(request):
        forwarded = request.headers.get("x-nexus-client-ip", "").strip()
        try:
            return str(ipaddress.ip_address(forwarded))
        except ValueError:
            pass
    return _client_ip(request)


def client_country(request: Request) -> str | None:
    """Two-letter country code from Cloudflare, only when it came through our Worker."""
    if not _from_trusted_proxy(request):
        return None
    code = request.headers.get("x-nexus-country", "").strip().upper()
    return code if len(code) == 2 and code.isalpha() and code not in ("XX", "T1") else None


def _membership(db: Session, user_id: uuid.UUID, org_id: uuid.UUID) -> OrganizationMember | None:
    return db.scalar(
        select(OrganizationMember).where(
            OrganizationMember.user_id == user_id, OrganizationMember.organization_id == org_id
        )
    )


def _from_api_token(db: Session, raw: str) -> AuthContext:
    token = db.scalar(select(ApiToken).where(ApiToken.token_hash == hash_api_token(raw)))
    now = datetime.now(UTC)
    if token is None or token.revoked_at is not None:
        raise AuthError("Invalid API token")
    if token.expires_at is not None and token.expires_at.replace(tzinfo=token.expires_at.tzinfo or UTC) < now:
        raise AuthError("API token has expired")
    user = db.get(User, token.user_id)
    membership = _membership(db, token.user_id, token.organization_id)
    if user is None or not user.is_active or membership is None:
        raise AuthError("API token owner no longer has access")
    token.last_used_at = now
    db.commit()
    return AuthContext(user=user, org_id=token.organization_id, role=membership.role, via="token",
                       scopes=tuple(token.scopes or ["read"]), token_id=token.id)


def get_current_user(request: Request, db: DB) -> tuple[User, uuid.UUID | None]:
    """Resolve the user from the session cookie (no organization requirement)."""
    raw = request.cookies.get(get_settings().session_cookie_name)
    if not raw:
        raise AuthError("Not authenticated")
    try:
        payload = decode_session_token(raw)
        user_id = uuid.UUID(payload["sub"])
        org_id = uuid.UUID(payload["org"]) if payload.get("org") else None
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise AuthError("Session is invalid or expired") from exc
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise AuthError("Session is invalid or expired")
    if user.sessions_valid_after is not None:
        valid_after = user.sessions_valid_after
        valid_after = valid_after if valid_after.tzinfo else valid_after.replace(tzinfo=UTC)
        issued_ms = int(payload.get("iatms") or int(payload.get("iat", 0)) * 1000)
        if issued_ms < int(valid_after.timestamp() * 1000):
            raise AuthError("Session is invalid or expired")  # signed out by a password reset
    return user, org_id


def get_context(request: Request, db: DB) -> AuthContext:
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        raw = auth_header[7:].strip()
        if raw.startswith(API_TOKEN_PREFIX):
            return _from_api_token(db, raw)
        raise AuthError("Unsupported bearer token")

    user, org_id = get_current_user(request, db)
    if org_id is None:
        raise ForbiddenError("No active organization", code="no_organization")
    membership = _membership(db, user.id, org_id)
    if membership is None:  # removed from org after the session was issued
        raise ForbiddenError("You are no longer a member of this organization")
    return AuthContext(user=user, org_id=org_id, role=membership.role)


Ctx = Annotated[AuthContext, Depends(get_context)]


def require_role(minimum: str, *, write: bool = False):
    """Dependency factory enforcing a minimum org role (and the `write` scope for API tokens)."""

    def checker(ctx: Ctx) -> AuthContext:
        if not ctx.has_role(minimum):
            raise ForbiddenError(f"This action requires the '{minimum}' role or higher")
        if write and "write" not in ctx.scopes:
            raise ForbiddenError("This API token does not have the 'write' scope")
        return ctx

    return checker


MemberCtx = Annotated[AuthContext, Depends(require_role("member", write=True))]
AdminCtx = Annotated[AuthContext, Depends(require_role("admin", write=True))]
OwnerCtx = Annotated[AuthContext, Depends(require_role("owner", write=True))]
