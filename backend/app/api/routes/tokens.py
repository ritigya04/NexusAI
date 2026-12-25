"""Personal API tokens, used by the MCP server and scripts.

A token is bound to one user and one organization. Only its SHA-256 hash is stored.
"""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Request, Response, status
from sqlalchemy import select

from app.api.deps import DB, Ctx, client_ip
from app.core.errors import ForbiddenError, NotFoundError
from app.core.security import generate_api_token
from app.models import ApiToken
from app.schemas.identity import ApiTokenCreated, ApiTokenOut, CreateApiTokenRequest
from app.services import audit

router = APIRouter(prefix="/tokens", tags=["api tokens"])


@router.get("", response_model=list[ApiTokenOut])
def list_tokens(ctx: Ctx, db: DB) -> list[ApiTokenOut]:
    rows = db.scalars(select(ApiToken).where(ApiToken.organization_id == ctx.org_id,
                                             ApiToken.user_id == ctx.user_id)
                      .order_by(ApiToken.created_at.desc())).all()
    return [ApiTokenOut.model_validate(r) for r in rows]


@router.post("", response_model=ApiTokenCreated, status_code=status.HTTP_201_CREATED)
def create_token(body: CreateApiTokenRequest, request: Request, ctx: Ctx, db: DB) -> ApiTokenCreated:
    if ctx.via != "session":
        raise ForbiddenError("API tokens can only be created from an interactive session")
    if "write" in body.scopes and not ctx.has_role("member"):
        raise ForbiddenError("Viewers cannot create write tokens")
    plaintext, digest = generate_api_token()
    expires = datetime.now(UTC) + timedelta(days=body.expires_in_days) if body.expires_in_days else None
    token = ApiToken(organization_id=ctx.org_id, user_id=ctx.user_id, name=body.name, token_hash=digest,
                     token_prefix=plaintext[:12], scopes=sorted(set(body.scopes)), expires_at=expires)
    db.add(token)
    db.commit()
    audit.record(db, "api_token.create", org_id=ctx.org_id, user_id=ctx.user_id, target_type="api_token",
                 target_id=token.id, details={"scopes": token.scopes}, ip=client_ip(request))
    return ApiTokenCreated(**ApiTokenOut.model_validate(token).model_dump(), token=plaintext)


@router.delete("/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_token(token_id: uuid.UUID, request: Request, ctx: Ctx, db: DB) -> Response:
    token = db.scalar(select(ApiToken).where(ApiToken.id == token_id, ApiToken.organization_id == ctx.org_id,
                                             ApiToken.user_id == ctx.user_id))
    if token is None:
        raise NotFoundError("Token not found")
    token.revoked_at = datetime.now(UTC)
    db.commit()
    audit.record(db, "api_token.revoke", org_id=ctx.org_id, user_id=ctx.user_id, target_type="api_token",
                 target_id=token.id, ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
