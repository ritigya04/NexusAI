"""Anonymous usage events for the owner's Insights page.

No raw IP address, user-agent string, name, email or document content is stored. A visitor is a keyed
one-way hash of IP + browser, so unique visitors can be counted without keeping the IP itself.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import Date, DateTime, Index, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, JSONType, utcnow


class AnalyticsEvent(IdMixin, Base):
    __tablename__ = "analytics_events"
    __table_args__ = (
        Index("ix_analytics_day_name", "day", "name"),
        Index("ix_analytics_created", "created_at"),
    )

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    day: Mapped[date] = mapped_column(Date)  # local day in ANALYTICS_TIMEZONE
    name: Mapped[str] = mapped_column(String(40))
    path: Mapped[str | None] = mapped_column(String(120))
    visitor: Mapped[str | None] = mapped_column(String(32), index=True)
    session_id: Mapped[str | None] = mapped_column(String(32))
    user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    org_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    device: Mapped[str | None] = mapped_column(String(10))
    os: Mapped[str | None] = mapped_column(String(12))
    browser: Mapped[str | None] = mapped_column(String(12))
    country: Mapped[str | None] = mapped_column(String(2))
    referrer: Mapped[str | None] = mapped_column(String(40))
    props: Mapped[dict] = mapped_column(JSONType, default=dict)
