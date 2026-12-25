"""Owner analytics: the cookie-free event collector and the owner-only Insights API."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, Response, status
from pydantic import BaseModel, Field

from app.api.deps import DB, client_country, client_ip, get_current_user
from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError
from app.core.rate_limit import rate_limiter
from app.services import analytics, identity

router = APIRouter(tags=["analytics"])


class EventIn(BaseModel):
    name: Literal["page_view", "client_error"]
    path: str = Field(max_length=300)
    session_id: str | None = Field(default=None, max_length=40)
    referrer: str | None = Field(default=None, max_length=253)
    device: str | None = Field(default=None, max_length=10)
    os: str | None = Field(default=None, max_length=12)
    browser: str | None = Field(default=None, max_length=12)
    kind: str | None = Field(default=None, max_length=40)


class EventBatch(BaseModel):
    events: list[EventIn] = Field(min_length=1, max_length=20)


@router.post("/analytics/events", status_code=status.HTTP_204_NO_CONTENT)
def collect(batch: EventBatch, request: Request, db: DB) -> Response:
    """Record anonymous page views. Always answers 204, so the browser learns nothing from the response."""
    s = get_settings()
    if not s.analytics_enabled:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    ip = client_ip(request)
    rate_limiter.check(f"analytics:{ip}", 120)
    user_id = org_id = None
    if request.cookies.get(s.session_cookie_name):
        try:  # signed-in visitors count towards active users; identity comes only from the session cookie
            user, org_id = get_current_user(request, db)
            if identity.is_owner(user):
                return Response(status_code=status.HTTP_204_NO_CONTENT)  # the owner's own visits are not counted
            user_id = user.id
        except AppError:
            org_id = None
    analytics.record_events(db, request, [e.model_dump() for e in batch.events], ip=ip,
                            country=client_country(request), user_id=user_id, org_id=org_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/owner/insights")
def insights(request: Request, db: DB, days: Annotated[int, Query(ge=1, le=180)] = 30) -> dict:
    """Usage across every workspace. Owners only: anyone else, signed in or not, gets 404."""
    try:
        user, _ = get_current_user(request, db)
    except AppError as exc:
        raise NotFoundError("Not found") from exc
    if not identity.is_owner(user):
        raise NotFoundError("Not found")
    analytics.purge_old_events(db)
    return analytics.build_insights(db, days)
