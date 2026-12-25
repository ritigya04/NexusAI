"""BM25 keyword retrieval.

Dense embeddings capture meaning but are weak on exact identifiers: error codes (ERR_CONN_RESET),
config keys (max_retry_attempts), function names, version numbers. BM25 scores exact term overlap,
weighting rare terms higher (IDF) and saturating repeated terms (k1) with length normalisation (b):

    score(q, d) = sum_t IDF(t) * f(t,d) * (k1 + 1) / (f(t,d) + k1 * (1 - b + b * |d| / avgdl))

The index is built in memory per organization from PostgreSQL chunks and rebuilt when the corpus
signature (chunk count + newest chunk) changes. That is fine for thousands of chunks per tenant; for
millions, move to Qdrant sparse vectors or PostgreSQL full-text search (see docs/RAG_PIPELINE.md).
"""

import math
import re
import threading
import uuid
from collections import Counter
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Document, DocumentChunk

_TOKEN = re.compile(r"[A-Za-z0-9_]+(?:[.\-/][A-Za-z0-9_]+)*")
STOPWORDS = frozenset(
    "a an and are as at be but by for from has have how i if in into is it its of on or our so that the "
    "their then there these they this to was we what when where which who why will with you your do does "
    "can should would could".split()
)


def tokenize(text: str) -> list[str]:
    tokens: list[str] = []
    for raw in _TOKEN.findall(text):
        word = raw.lower()
        if word in STOPWORDS:
            continue
        tokens.append(word)
        parts = [p for p in re.split(r"[._\-/]", word) if p]
        if len(parts) > 1:  # also index the pieces of "payment_service.retry" for partial matches
            tokens.extend(p for p in parts if p not in STOPWORDS and len(p) > 1)
    return tokens


@dataclass
class _Index:
    signature: tuple
    ids: list[str]
    doc_ids: list[str]
    term_freqs: list[Counter]
    lengths: list[int]
    avgdl: float
    df: Counter


class BM25Index:
    def __init__(self, k1: float = 1.5, b: float = 0.75) -> None:
        self.k1, self.b = k1, b
        self._cache: dict[uuid.UUID, _Index] = {}
        self._lock = threading.Lock()

    def _signature(self, db: Session, org_id: uuid.UUID) -> tuple:
        row = db.execute(
            select(func.count(DocumentChunk.id), func.max(DocumentChunk.created_at))
            .join(Document, Document.id == DocumentChunk.document_id)
            .where(DocumentChunk.organization_id == org_id, Document.status == "ready")
        ).one()
        return (row[0], str(row[1]))

    def _build(self, db: Session, org_id: uuid.UUID, signature: tuple) -> _Index:
        rows = db.execute(
            select(DocumentChunk.id, DocumentChunk.document_id, DocumentChunk.text, DocumentChunk.section,
                   Document.title)
            .join(Document, Document.id == DocumentChunk.document_id)
            .where(DocumentChunk.organization_id == org_id, Document.status == "ready")
        ).all()
        tfs, lengths, df = [], [], Counter()
        for r in rows:
            toks = tokenize(f"{r.title} {r.section or ''} {r.text}")
            tf = Counter(toks)
            tfs.append(tf)
            lengths.append(len(toks))
            df.update(tf.keys())
        avgdl = (sum(lengths) / len(lengths)) if lengths else 0.0
        return _Index(signature, [str(r.id) for r in rows], [str(r.document_id) for r in rows], tfs, lengths,
                      avgdl, df)

    def _index(self, db: Session, org_id: uuid.UUID) -> _Index:
        sig = self._signature(db, org_id)
        with self._lock:
            idx = self._cache.get(org_id)
            if idx is None or idx.signature != sig:
                idx = self._build(db, org_id, sig)
                self._cache[org_id] = idx
            return idx

    def search(self, db: Session, org_id: uuid.UUID, query: str, limit: int,
               document_ids: list[uuid.UUID] | None = None) -> list[tuple[str, float]]:
        idx = self._index(db, org_id)
        terms = list(dict.fromkeys(tokenize(query)))
        if not idx.ids or not terms:
            return []
        n = len(idx.ids)
        allowed = {str(d) for d in document_ids} if document_ids else None
        scores: list[tuple[str, float]] = []
        for i, tf in enumerate(idx.term_freqs):
            if allowed is not None and idx.doc_ids[i] not in allowed:
                continue
            score = 0.0
            norm = self.k1 * (1 - self.b + self.b * idx.lengths[i] / (idx.avgdl or 1))
            for t in terms:
                f = tf.get(t)
                if not f:
                    continue
                idf = math.log(1 + (n - idx.df[t] + 0.5) / (idx.df[t] + 0.5))
                score += idf * f * (self.k1 + 1) / (f + norm)
            if score > 0:
                scores.append((idx.ids[i], score))
        scores.sort(key=lambda x: x[1], reverse=True)
        return scores[:limit]

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()


bm25_index = BM25Index()
