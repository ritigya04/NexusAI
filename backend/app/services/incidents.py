"""Incident management and similar-incident retrieval.

Each incident is embedded (title, description, category, top error signatures, resolution) and stored in
Qdrant with source_type="incident", so a new incident can be matched against past ones semantically.
"""

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError
from app.incidents.log_parser import analyze_logs
from app.models import Incident
from app.rag.embeddings import get_embedder
from app.rag.vector_store import get_vector_store

logger = logging.getLogger("nexusai.incidents")


def incident_text(inc: Incident) -> str:
    errors = "; ".join(e["example"] for e in (inc.log_analysis or {}).get("top_errors", [])[:3])
    parts = [inc.title, inc.description, f"category: {inc.category}" if inc.category else "",
             f"service: {inc.service}" if inc.service else "", errors,
             f"resolution: {inc.resolution}" if inc.resolution else ""]
    return "\n".join(p for p in parts if p)[:4000]


def index_incident(inc: Incident) -> None:
    try:
        vector = get_embedder().embed_documents([incident_text(inc)])[0]
        get_vector_store().upsert(inc.organization_id, [(str(inc.id), vector, {
            "source_type": "incident", "incident_id": str(inc.id), "title": inc.title,
            "status": inc.status, "severity": inc.severity})])
    except Exception:  # similarity search is a best-effort enhancement; never fail the write
        logger.exception("failed to index incident")


def analyze(inc: Incident) -> None:
    analysis = analyze_logs(inc.logs or "", f"{inc.title}\n{inc.description}")
    inc.log_analysis = analysis.to_dict()
    inc.category = analysis.category


def create_incident(db: Session, org_id: uuid.UUID, user_id: uuid.UUID, **fields) -> Incident:
    inc = Incident(organization_id=org_id, created_by=user_id, **fields)
    analyze(inc)
    db.add(inc)
    db.commit()
    index_incident(inc)
    return inc


def get_incident(db: Session, org_id: uuid.UUID, incident_id: uuid.UUID) -> Incident:
    inc = db.scalar(select(Incident).where(Incident.id == incident_id, Incident.organization_id == org_id))
    if inc is None:
        raise NotFoundError("Incident not found")
    return inc


def update_incident(db: Session, inc: Incident, changes: dict) -> Incident:
    logs_changed = "logs" in changes and changes["logs"] != inc.logs
    for key, value in changes.items():
        setattr(inc, key, value)
    if changes.get("status") == "resolved" and inc.resolved_at is None:
        inc.resolved_at = datetime.now(UTC)
    elif "status" in changes and changes["status"] != "resolved":
        inc.resolved_at = None
    if logs_changed or "title" in changes or "description" in changes:
        analyze(inc)
    db.commit()
    index_incident(inc)
    return inc


def delete_incident(db: Session, inc: Incident) -> None:
    try:
        get_vector_store().delete_ids([str(inc.id)])
    except Exception:
        logger.exception("failed to delete incident vector")
    db.delete(inc)
    db.commit()


def list_incidents(db: Session, org_id: uuid.UUID, *, q: str | None, status: str | None, severity: str | None,
                   limit: int, offset: int) -> tuple[list[Incident], int]:
    stmt = select(Incident).where(Incident.organization_id == org_id)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Incident.title).like(like), func.lower(Incident.description).like(like),
                              func.lower(Incident.service).like(like)))
    if status:
        stmt = stmt.where(Incident.status == status)
    if severity:
        stmt = stmt.where(Incident.severity == severity)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Incident.created_at.desc()).limit(limit).offset(offset)).all()
    return list(rows), total


def similar_incidents(db: Session, org_id: uuid.UUID, text: str, *, limit: int = 5,
                      exclude: uuid.UUID | None = None) -> list[tuple[Incident, float]]:
    vector = get_embedder().embed_query(text)
    hits = get_vector_store().search(org_id, vector, limit, source_type="incident",
                                     exclude_ids=[str(exclude)] if exclude else None)
    ids = [uuid.UUID(h.id) for h in hits]
    rows = {i.id: i for i in db.scalars(select(Incident).where(Incident.id.in_(ids),
                                                               Incident.organization_id == org_id))} if ids else {}
    return [(rows[uuid.UUID(h.id)], h.score) for h in hits if uuid.UUID(h.id) in rows]
