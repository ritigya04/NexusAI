"""Knowledge base: document upload, listing and deletion. Every query is scoped by organization."""

import hashlib
import logging
import re
import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, NotFoundError
from app.ingestion.parsers import MIME_TYPES, detect_type
from app.integrations.storage import get_storage
from app.models import Document
from app.rag.vector_store import get_vector_store

logger = logging.getLogger("nexusai.knowledge")


class FileTooLargeError(AppError):
    status_code = 413
    code = "file_too_large"


def safe_filename(name: str) -> str:
    name = name.replace("\\", "/").split("/")[-1]
    name = re.sub(r"[^A-Za-z0-9._ -]", "_", name).strip(" .") or "document"
    return name[:200]


def create_document(db: Session, *, org_id: uuid.UUID, user_id: uuid.UUID | None, filename: str, data: bytes,
                    source_type: str = "upload", source_ref: str | None = None,
                    title: str | None = None) -> Document:
    limit = get_settings().max_upload_mb * 1024 * 1024
    if len(data) > limit:
        raise FileTooLargeError(f"File exceeds the {get_settings().max_upload_mb} MB limit")
    kind = detect_type(filename, data)
    checksum = hashlib.sha256(data).hexdigest()
    duplicate = db.scalar(select(Document).where(Document.organization_id == org_id,
                                                 Document.checksum_sha256 == checksum))
    if duplicate:
        raise ConflictError(f"This file was already uploaded as '{duplicate.title}'", code="duplicate_document",
                            details={"document_id": str(duplicate.id)})
    clean_name = safe_filename(filename)
    doc_id = uuid.uuid4()
    key = f"{org_id}/{doc_id}/{clean_name}"
    get_storage().put(key, data, MIME_TYPES[kind])
    doc = Document(id=doc_id, organization_id=org_id, uploaded_by=user_id, title=(title or clean_name)[:255],
                   filename=clean_name, content_type=kind, size_bytes=len(data), checksum_sha256=checksum,
                   storage_key=key, source_type=source_type, source_ref=source_ref, status="queued")
    db.add(doc)
    db.commit()
    return doc


def get_document(db: Session, org_id: uuid.UUID, document_id: uuid.UUID) -> Document:
    doc = db.scalar(select(Document).where(Document.id == document_id, Document.organization_id == org_id))
    if doc is None:
        raise NotFoundError("Document not found")
    return doc


def list_documents(db: Session, org_id: uuid.UUID, *, q: str | None, status: str | None, limit: int,
                   offset: int) -> tuple[list[Document], int]:
    stmt = select(Document).where(Document.organization_id == org_id)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Document.title).like(like), func.lower(Document.filename).like(like)))
    if status:
        stmt = stmt.where(Document.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Document.created_at.desc()).limit(limit).offset(offset)).all()
    return list(rows), total


def delete_document(db: Session, doc: Document) -> None:
    get_vector_store().delete_where(doc.organization_id, document_id=str(doc.id))
    try:
        get_storage().delete(doc.storage_key)
    except Exception:  # the DB row and vectors matter more than a leftover blob
        logger.warning("failed to delete stored file", extra={"fields": {"key": doc.storage_key}})
    db.delete(doc)
    db.commit()


def mark_for_reprocess(db: Session, doc: Document) -> Document:
    doc.version += 1
    doc.status = "queued"
    doc.error_message = None
    db.commit()
    return doc


def purge_org_vectors(org_id: uuid.UUID) -> None:
    try:
        get_vector_store().delete_where(org_id)
    except Exception:
        logger.exception("failed to purge vectors for org", extra={"fields": {"org_id": str(org_id)}})
