import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class DocumentOut(ORMModel):
    id: uuid.UUID
    title: str
    filename: str
    content_type: str
    size_bytes: int
    source_type: str
    source_ref: str | None
    status: str
    error_message: str | None
    version: int
    page_count: int | None
    chunk_count: int
    token_estimate: int
    created_at: datetime
    processed_at: datetime | None


class DocumentDetail(DocumentOut):
    checksum_sha256: str
    metadata: dict = Field(default_factory=dict)
    uploaded_by: uuid.UUID | None


class ChunkOut(ORMModel):
    id: uuid.UUID
    chunk_index: int
    text: str
    page: int | None
    section: str | None
    token_estimate: int


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    top_k: int = Field(6, ge=1, le=20)
    mode: Literal["dense", "sparse", "hybrid"] = "hybrid"
    rerank: bool = True
    document_ids: list[uuid.UUID] | None = None


class SearchHit(BaseModel):
    chunk_id: str
    document_id: str
    title: str
    text: str
    page: int | None
    section: str | None
    score: float
    dense_rank: int | None
    sparse_rank: int | None
    rerank_score: float | None


class SearchResponse(BaseModel):
    query: str
    mode: str
    reranked: bool
    hits: list[SearchHit]
    timings_ms: dict[str, int]
    candidates: dict[str, int]
