"""Hybrid retrieval: dense vector search + BM25, fused with RRF, then cross-encoder reranking.

    query ──► embed ──► Qdrant (org filter) ──► top N dense ─┐
          └─► BM25 over org chunks ──────────► top N sparse ─┴─► RRF ─► rerank ─► top K

`mode` lets the evaluation suite compare dense-only, sparse-only, hybrid and hybrid+rerank on the
same golden questions, which is how we prove each stage earns its cost.
"""

import time
import uuid
from dataclasses import asdict, dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Document, DocumentChunk
from app.rag.bm25 import bm25_index
from app.rag.embeddings import get_embedder
from app.rag.fusion import reciprocal_rank_fusion
from app.rag.rerank import get_reranker
from app.rag.vector_store import get_vector_store

Mode = Literal["dense", "sparse", "hybrid"]


@dataclass
class RetrievedChunk:
    chunk_id: str
    document_id: str
    title: str
    text: str
    page: int | None
    section: str | None
    score: float
    dense_rank: int | None = None
    sparse_rank: int | None = None
    rerank_score: float | None = None


@dataclass
class RetrievalResult:
    query: str
    mode: str
    reranked: bool
    chunks: list[RetrievedChunk]
    timings_ms: dict[str, int] = field(default_factory=dict)
    candidates: dict[str, int] = field(default_factory=dict)

    def debug(self) -> dict:
        return {"query": self.query, "mode": self.mode, "reranked": self.reranked,
                "timings_ms": self.timings_ms, "candidates": self.candidates,
                "chunks": [{"chunk_id": c.chunk_id, "score": round(c.score, 4), "dense_rank": c.dense_rank,
                            "sparse_rank": c.sparse_rank,
                            "rerank_score": None if c.rerank_score is None else round(c.rerank_score, 3)}
                           for c in self.chunks]}


def _ms(start: float) -> int:
    return int((time.perf_counter() - start) * 1000)


def retrieve(db: Session, org_id: uuid.UUID, query: str, *, mode: Mode = "hybrid", rerank: bool = True,
             top_k: int | None = None, document_ids: list[uuid.UUID] | None = None) -> RetrievalResult:
    s = get_settings()
    top_k = top_k or s.retrieval_top_k
    n = s.retrieval_candidates
    timings: dict[str, int] = {}
    dense_ids: list[str] = []
    sparse_ids: list[str] = []

    if mode in ("dense", "hybrid"):
        t = time.perf_counter()
        vector = get_embedder().embed_query(query)
        timings["embed"] = _ms(t)
        t = time.perf_counter()
        hits = get_vector_store().search(org_id, vector, n, source_type="document", document_ids=document_ids)
        dense_ids = [h.id for h in hits]
        timings["dense"] = _ms(t)
    if mode in ("sparse", "hybrid"):
        t = time.perf_counter()
        sparse_ids = [cid for cid, _ in bm25_index.search(db, org_id, query, n, document_ids)]
        timings["sparse"] = _ms(t)

    if mode == "hybrid":
        fused = reciprocal_rank_fusion([dense_ids, sparse_ids], k=s.rrf_k)
    else:
        ranked = dense_ids or sparse_ids
        fused = [(cid, 1.0 / (s.rrf_k + i)) for i, cid in enumerate(ranked, start=1)]
    fused = fused[:n]

    # Load text from PostgreSQL (the source of truth), filtered by org again as defense in depth.
    ids = [uuid.UUID(cid) for cid, _ in fused]
    rows = {str(c.id): (c, title) for c, title in db.execute(
        select(DocumentChunk, Document.title).join(Document, Document.id == DocumentChunk.document_id)
        .where(DocumentChunk.id.in_(ids), DocumentChunk.organization_id == org_id, Document.status == "ready")
    ).all()} if ids else {}
    dense_rank = {cid: i for i, cid in enumerate(dense_ids, start=1)}
    sparse_rank = {cid: i for i, cid in enumerate(sparse_ids, start=1)}
    candidates = [
        RetrievedChunk(chunk_id=cid, document_id=str(rows[cid][0].document_id), title=rows[cid][1],
                       text=rows[cid][0].text, page=rows[cid][0].page, section=rows[cid][0].section,
                       score=score, dense_rank=dense_rank.get(cid), sparse_rank=sparse_rank.get(cid))
        for cid, score in fused if cid in rows
    ]

    reranker = get_reranker() if rerank else None
    reranked = False
    if reranker and candidates:
        t = time.perf_counter()
        scores = reranker.score(query, [c.text for c in candidates])
        for c, sc in zip(candidates, scores, strict=True):
            c.rerank_score = sc
        candidates.sort(key=lambda c: c.rerank_score or 0.0, reverse=True)
        keep = max(1, s.min_kept_chunks)
        candidates = candidates[:keep] + [c for c in candidates[keep:]
                                          if (c.rerank_score or 0) >= s.min_rerank_score]
        timings["rerank"] = _ms(t)
        reranked = True

    return RetrievalResult(query=query, mode=mode, reranked=reranked, chunks=candidates[:top_k],
                           timings_ms=timings,
                           candidates={"dense": len(dense_ids), "sparse": len(sparse_ids), "fused": len(fused)})


def to_dict(chunk: RetrievedChunk) -> dict:
    return asdict(chunk)
