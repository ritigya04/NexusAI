"""Document ingestion pipeline: storage -> parse -> clean -> chunk -> embed -> index.

Runs as a background task after the upload request returns, and updates `documents.status`
(queued -> processing -> ready | failed) so the UI can show progress.
"""

import logging
import time
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete

from app.core.config import get_settings
from app.core.errors import AppError
from app.db.session import session_factory
from app.ingestion.chunking import chunk_blocks, contextualize
from app.ingestion.parsers import parse
from app.integrations.storage import get_storage
from app.models import Document, DocumentChunk
from app.rag.embeddings import get_embedder
from app.rag.vector_store import get_vector_store

logger = logging.getLogger("nexusai.ingestion")


def process_document(document_id: uuid.UUID) -> None:
    settings = get_settings()
    db = session_factory()()
    started = time.perf_counter()
    try:
        doc = db.get(Document, document_id)
        if doc is None:
            return
        doc.status, doc.error_message = "processing", None
        db.commit()

        data = get_storage().get(doc.storage_key)
        parsed = parse(doc.content_type, data)
        if parsed.metadata.get("title") and doc.title == doc.filename:
            doc.title = parsed.metadata["title"][:255]
        chunks = chunk_blocks(parsed.blocks, settings.chunk_size_chars, settings.chunk_overlap_chars)
        if not chunks:
            raise AppError("No text could be extracted from this document", code="empty_document")

        # Replace any previous version of this document atomically from the reader's perspective:
        # old vectors are removed by document_id, then the new chunks are indexed.
        store = get_vector_store()
        store.delete_where(doc.organization_id, document_id=str(doc.id))
        db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == doc.id))

        rows = [
            DocumentChunk(id=uuid.uuid4(), organization_id=doc.organization_id, document_id=doc.id,
                          version=doc.version, chunk_index=c.index, text=c.text, page=c.page,
                          section=c.section, char_start=c.char_start, char_end=c.char_end,
                          token_estimate=c.token_estimate)
            for c in chunks
        ]
        embedder = get_embedder()
        vectors: list[list[float]] = []
        texts = [contextualize(doc.title, r.section, r.text) for r in rows]
        for i in range(0, len(texts), 64):
            vectors.extend(embedder.embed_documents(texts[i:i + 64]))

        store.upsert(doc.organization_id, [
            (str(r.id), v, {
                "source_type": "document", "document_id": str(doc.id), "chunk_index": r.chunk_index,
                "content_type": doc.content_type, "origin": doc.source_type, "page": r.page,
                "section": r.section, "document_version": doc.version, "title": doc.title,
            })
            for r, v in zip(rows, vectors, strict=True)
        ])
        db.add_all(rows)
        doc.chunk_count = len(rows)
        doc.token_estimate = sum(r.token_estimate for r in rows)
        doc.page_count = parsed.page_count
        doc.doc_metadata = {**(doc.doc_metadata or {}), **parsed.metadata,
                            "embedding_model": embedder.name,
                            "processing_ms": int((time.perf_counter() - started) * 1000)}
        doc.status = "ready"
        doc.processed_at = datetime.now(UTC)
        db.commit()
        logger.info("document processed", extra={"fields": {"document_id": str(doc.id), "chunks": len(rows)}})
    except Exception as exc:
        db.rollback()
        message = exc.message if isinstance(exc, AppError) else "Processing failed due to an internal error"
        logger.exception("document processing failed", extra={"fields": {"document_id": str(document_id)}})
        doc = db.get(Document, document_id)
        if doc is not None:
            doc.status, doc.error_message = "failed", message
            db.commit()
    finally:
        db.close()

