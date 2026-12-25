"""Qdrant access layer.

One collection holds every tenant's vectors. Each point's payload carries `org_id`, and EVERY
query in this module adds a mandatory `org_id` filter. Callers cannot opt out of it.

Point ids equal the PostgreSQL chunk id (documents) or incident id (incidents), so the two stores
can be joined and kept consistent.
"""

import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from qdrant_client import QdrantClient, models

from app.core.config import get_settings
from app.core.errors import ServiceUnavailableError

logger = logging.getLogger("nexusai.qdrant")


@dataclass
class VectorHit:
    id: str
    score: float
    payload: dict[str, Any]


class VectorStore:
    def __init__(self, client: QdrantClient, collection: str, dim: int) -> None:
        self.client = client
        self.collection = collection
        self.dim = dim
        self._ready = False

    def ensure_collection(self) -> None:
        if self._ready:
            return
        try:
            if not self.client.collection_exists(self.collection):
                self.client.create_collection(
                    self.collection,
                    vectors_config=models.VectorParams(size=self.dim, distance=models.Distance.COSINE),
                )
                for field in ("org_id", "source_type", "document_id"):
                    self.client.create_payload_index(self.collection, field, models.PayloadSchemaType.KEYWORD)
            else:
                info = self.client.get_collection(self.collection)
                params = info.config.params.vectors
                size = params.size if isinstance(params, models.VectorParams) else None
                if size is not None and size != self.dim:
                    raise ServiceUnavailableError(
                        f"Qdrant collection '{self.collection}' has dimension {size}, but the embedding "
                        f"model produces {self.dim}. Use a new QDRANT_COLLECTION or re-create it.",
                        code="vector_dimension_mismatch",
                    )
        except ServiceUnavailableError:
            raise
        except Exception as exc:  # network/auth errors
            logger.exception("Qdrant unavailable")
            raise ServiceUnavailableError("Vector database is unavailable", code="qdrant_unavailable") from exc
        self._ready = True

    @staticmethod
    def _org_filter(org_id: uuid.UUID, source_type: str | None = None,
                    document_ids: Sequence[uuid.UUID] | None = None,
                    exclude_ids: Sequence[str] | None = None) -> models.Filter:
        must: list[Any] = [models.FieldCondition(key="org_id", match=models.MatchValue(value=str(org_id)))]
        if source_type:
            must.append(models.FieldCondition(key="source_type", match=models.MatchValue(value=source_type)))
        if document_ids:
            must.append(models.FieldCondition(key="document_id",
                                              match=models.MatchAny(any=[str(d) for d in document_ids])))
        must_not: list[Any] = []
        if exclude_ids:
            must_not.append(models.HasIdCondition(has_id=list(exclude_ids)))
        return models.Filter(must=must, must_not=must_not or None)

    def upsert(self, org_id: uuid.UUID, points: Sequence[tuple[str, list[float], dict[str, Any]]]) -> None:
        self.ensure_collection()
        batch = [
            models.PointStruct(id=pid, vector=vec, payload={**payload, "org_id": str(org_id)})
            for pid, vec, payload in points
        ]
        for i in range(0, len(batch), 128):
            self.client.upsert(self.collection, batch[i:i + 128], wait=True)

    def search(self, org_id: uuid.UUID, vector: list[float], limit: int, *, source_type: str | None = None,
               document_ids: Sequence[uuid.UUID] | None = None,
               exclude_ids: Sequence[str] | None = None) -> list[VectorHit]:
        self.ensure_collection()
        try:
            res = self.client.query_points(
                self.collection, query=vector, limit=limit, with_payload=True,
                query_filter=self._org_filter(org_id, source_type, document_ids, exclude_ids),
            )
        except Exception as exc:
            logger.exception("Qdrant search failed")
            raise ServiceUnavailableError("Vector search failed", code="qdrant_unavailable") from exc
        hits = [VectorHit(id=str(p.id), score=float(p.score), payload=p.payload or {}) for p in res.points]
        # Defense in depth: never return a point from another tenant even if a filter was misbuilt.
        return [h for h in hits if h.payload.get("org_id") == str(org_id)]

    def delete_where(self, org_id: uuid.UUID, **conditions: str) -> None:
        self.ensure_collection()
        must = [models.FieldCondition(key="org_id", match=models.MatchValue(value=str(org_id)))]
        must += [models.FieldCondition(key=k, match=models.MatchValue(value=v)) for k, v in conditions.items()]
        self.client.delete(self.collection, points_selector=models.FilterSelector(filter=models.Filter(must=must)),
                           wait=True)

    def delete_ids(self, ids: Sequence[str]) -> None:
        if ids:
            self.ensure_collection()
            self.client.delete(self.collection, points_selector=models.PointIdsList(points=list(ids)), wait=True)

    def ping(self) -> bool:
        try:
            self.client.get_collections()
            return True
        except Exception:
            return False


_override: VectorStore | None = None


def set_vector_store(store: VectorStore | None) -> None:
    global _override
    _override = store


@lru_cache
def _build() -> VectorStore:
    s = get_settings()
    client = (QdrantClient(":memory:") if s.qdrant_url == ":memory:"
              else QdrantClient(url=s.qdrant_url, api_key=s.qdrant_api_key or None, timeout=30))
    return VectorStore(client, s.qdrant_collection, s.embedding_dim)


def get_vector_store() -> VectorStore:
    return _override or _build()
