"""Embedding providers.

An embedding model maps text to a fixed-length vector such that texts with similar meaning end up
close together (high cosine similarity). We use BAAI/bge-small-en-v1.5 (384 dimensions):
small enough to run on CPU in a free-tier container, strong on English retrieval benchmarks.

Providers:
- fastembed (default): runs BGE through ONNX Runtime. No PyTorch, so the backend image stays small.
- sentence-transformers: same BGE weights through PyTorch (install the optional extra).
- hash: deterministic feature hashing. NOT semantic. Used by the offline test-suite only.
"""

import hashlib
import math
import re
from collections.abc import Sequence
from functools import lru_cache
from typing import Protocol

from app.core.config import get_settings

BGE_QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: "


class Embedder(Protocol):
    name: str
    dim: int

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


class FastEmbedEmbedder:
    def __init__(self, model_name: str, dim: int, cache_dir: str | None = None) -> None:
        from fastembed import TextEmbedding

        self.name = model_name
        self.dim = dim
        self._model = TextEmbedding(model_name=model_name, cache_dir=cache_dir)

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [v.tolist() for v in self._model.passage_embed(list(texts), batch_size=32)]

    def embed_query(self, text: str) -> list[float]:
        # query_embed applies the model-specific query instruction for BGE models.
        return next(iter(self._model.query_embed(text))).tolist()


class SentenceTransformerEmbedder:
    def __init__(self, model_name: str, dim: int, cache_dir: str | None = None) -> None:
        from sentence_transformers import SentenceTransformer  # optional dependency

        self.name = model_name
        self.dim = dim
        self._model = SentenceTransformer(model_name, cache_folder=cache_dir)
        self._query_prefix = BGE_QUERY_INSTRUCTION if "bge" in model_name.lower() else ""

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return self._model.encode(list(texts), normalize_embeddings=True, batch_size=32).tolist()

    def embed_query(self, text: str) -> list[float]:
        return self._model.encode(self._query_prefix + text, normalize_embeddings=True).tolist()


_TOKEN_RE = re.compile(r"[a-z0-9]+")


class HashEmbedder:
    """Bag-of-words feature hashing. Deterministic and dependency-free; captures word overlap only."""

    def __init__(self, dim: int = 384) -> None:
        self.name = "hash"
        self.dim = dim

    def _vector(self, text: str) -> list[float]:
        vec = [0.0] * self.dim
        tokens = _TOKEN_RE.findall(text.lower())
        for gram in tokens + [f"{a}_{b}" for a, b in zip(tokens, tokens[1:], strict=False)]:
            h = int.from_bytes(hashlib.blake2b(gram.encode(), digest_size=8).digest(), "big")
            vec[h % self.dim] += 1.0 if (h >> 63) == 0 else -1.0
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        return [v / norm for v in vec]

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._vector(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._vector(text)


_override: Embedder | None = None


def set_embedder(embedder: Embedder | None) -> None:
    """Test hook: replace the process-wide embedder."""
    global _override
    _override = embedder


@lru_cache
def _build() -> Embedder:
    s = get_settings()
    if s.embedding_provider == "hash":
        return HashEmbedder(s.embedding_dim)
    if s.embedding_provider == "sentence-transformers":
        return SentenceTransformerEmbedder(s.embedding_model, s.embedding_dim, s.model_cache_dir)
    return FastEmbedEmbedder(s.embedding_model, s.embedding_dim, s.model_cache_dir)


def get_embedder() -> Embedder:
    return _override or _build()
