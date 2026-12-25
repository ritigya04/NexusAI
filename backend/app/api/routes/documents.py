import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, File, Form, Query, Request, Response, UploadFile, status
from sqlalchemy import select

from app.api.deps import DB, AdminCtx, Ctx, MemberCtx, client_ip
from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.ingestion.pipeline import process_document
from app.models import Document, DocumentChunk, Incident
from app.schemas.common import Page
from app.schemas.knowledge import ChunkOut, DocumentDetail, DocumentOut
from app.services import audit, knowledge

router = APIRouter(prefix="/documents", tags=["documents"])


def _detail(doc) -> DocumentDetail:
    return DocumentDetail(**DocumentOut.model_validate(doc).model_dump(), checksum_sha256=doc.checksum_sha256,
                          metadata=doc.doc_metadata or {}, uploaded_by=doc.uploaded_by)


@router.post("", response_model=DocumentOut, status_code=status.HTTP_202_ACCEPTED)
async def upload_document(request: Request, ctx: MemberCtx, db: DB, background: BackgroundTasks,
                          file: UploadFile = File(...), title: str | None = Form(None)) -> DocumentOut:
    """Upload a PDF, DOCX, Markdown or TXT file. Processing continues in the background (status: queued)."""
    s = get_settings()
    rate_limiter.check_all((f"upload:{ctx.user_id}", s.rate_limit_upload_per_min, 60),
                           (f"upload-org:{ctx.org_id}", s.rate_limit_upload_org_per_min, 60))
    limit = s.max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)  # read at most limit+1 bytes; never buffer an unbounded body
    doc = knowledge.create_document(db, org_id=ctx.org_id, user_id=ctx.user_id,
                                    filename=file.filename or "document", data=data,
                                    title=title.strip() if title and title.strip() else None)
    audit.record(db, "document.upload", org_id=ctx.org_id, user_id=ctx.user_id, target_type="document",
                 target_id=doc.id, details={"filename": doc.filename, "size": doc.size_bytes}, ip=client_ip(request))
    background.add_task(process_document, doc.id)
    return DocumentOut.model_validate(doc)


@router.post("/reindex", status_code=status.HTTP_202_ACCEPTED)
def reindex(request: Request, ctx: AdminCtx, db: DB, background: BackgroundTasks) -> dict:
    """Rebuild every vector of this organization from PostgreSQL and stored files.

    Needed when the vector database was recreated (for example a Qdrant Cloud free cluster deleted after
    inactivity) or after switching embedding models. PostgreSQL and object storage are the source of truth.
    """
    rate_limiter.check(f"reindex-org:{ctx.org_id}", get_settings().rate_limit_reindex_org_per_hour, 3600)
    from app.services.incidents import index_incident

    docs = db.scalars(select(Document).where(Document.organization_id == ctx.org_id)).all()
    for doc in docs:
        knowledge.mark_for_reprocess(db, doc)
        background.add_task(process_document, doc.id)
    incidents = db.scalars(select(Incident).where(Incident.organization_id == ctx.org_id)).all()
    for inc in incidents:
        background.add_task(index_incident, inc)
    audit.record(db, "knowledge.reindex", org_id=ctx.org_id, user_id=ctx.user_id,
                 details={"documents": len(docs), "incidents": len(incidents)}, ip=client_ip(request))
    return {"documents": len(docs), "incidents": len(incidents)}


@router.get("", response_model=Page[DocumentOut])
def list_documents(ctx: Ctx, db: DB, q: str | None = Query(None, max_length=200),
                   status_filter: Literal["queued", "processing", "ready", "failed"] | None = Query(
                       None, alias="status"),
                   limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0)) -> Page[DocumentOut]:
    rows, total = knowledge.list_documents(db, ctx.org_id, q=q, status=status_filter, limit=limit, offset=offset)
    return Page(items=[DocumentOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)


@router.get("/{document_id}", response_model=DocumentDetail)
def get_document(document_id: uuid.UUID, ctx: Ctx, db: DB) -> DocumentDetail:
    return _detail(knowledge.get_document(db, ctx.org_id, document_id))


@router.get("/{document_id}/chunks", response_model=Page[ChunkOut])
def list_chunks(document_id: uuid.UUID, ctx: Ctx, db: DB, limit: int = Query(20, ge=1, le=100),
                offset: int = Query(0, ge=0)) -> Page[ChunkOut]:
    doc = knowledge.get_document(db, ctx.org_id, document_id)
    rows = db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == doc.id,
                                                  DocumentChunk.organization_id == ctx.org_id)
                      .order_by(DocumentChunk.chunk_index).limit(limit).offset(offset)).all()
    return Page(items=[ChunkOut.model_validate(r) for r in rows], total=doc.chunk_count, limit=limit, offset=offset)


@router.post("/{document_id}/reprocess", response_model=DocumentOut, status_code=status.HTTP_202_ACCEPTED)
def reprocess(document_id: uuid.UUID, request: Request, ctx: MemberCtx, db: DB,
              background: BackgroundTasks) -> DocumentOut:
    s = get_settings()
    rate_limiter.check_all((f"upload:{ctx.user_id}", s.rate_limit_upload_per_min, 60),
                           (f"upload-org:{ctx.org_id}", s.rate_limit_upload_org_per_min, 60))
    doc = knowledge.mark_for_reprocess(db, knowledge.get_document(db, ctx.org_id, document_id))
    audit.record(db, "document.reprocess", org_id=ctx.org_id, user_id=ctx.user_id, target_type="document",
                 target_id=doc.id, ip=client_ip(request))
    background.add_task(process_document, doc.id)
    return DocumentOut.model_validate(doc)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(document_id: uuid.UUID, request: Request, ctx: MemberCtx, db: DB) -> Response:
    doc = knowledge.get_document(db, ctx.org_id, document_id)
    title = doc.title
    knowledge.delete_document(db, doc)
    audit.record(db, "document.delete", org_id=ctx.org_id, user_id=ctx.user_id, target_type="document",
                 target_id=document_id, details={"title": title}, ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
