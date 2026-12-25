"""Audit logging for security-relevant actions."""

import logging
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog

logger = logging.getLogger("nexusai.audit")


def record(
    db: Session,
    action: str,
    *,
    org_id: uuid.UUID | None,
    user_id: uuid.UUID | None,
    target_type: str | None = None,
    target_id: str | uuid.UUID | None = None,
    details: dict[str, Any] | None = None,
    ip: str | None = None,
    commit: bool = True,
) -> None:
    db.add(AuditLog(
        organization_id=org_id, user_id=user_id, action=action, target_type=target_type,
        target_id=str(target_id) if target_id else None, details=details or {}, ip_address=ip,
    ))
    if commit:
        db.commit()
    logger.info("audit", extra={"fields": {"action": action, "org_id": str(org_id), "user_id": str(user_id),
                                           "target": f"{target_type}:{target_id}"}})
