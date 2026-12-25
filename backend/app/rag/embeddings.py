"""Embedding providers.

An embedding model maps text to a fixed-length vector such that texts with similar meaning end up
close together (high cosine similarity). We use BAAI/bge-small-en-v1.5 (384 dimensions):
small enough to run on CPU in a free-tier container, strong on English retrieval benchmarks.

Providers:
- fastembed (default): runs BGE through ONNX Runtime. No PyTorch, so the backend image stays small.
- sentence-transformers: same BGE weights through PyTorch (install the optional extra).
- gemini: Google's embedding API; no local model, for small free-tier servers.
- hash: deterministic feature hashing. NOT semantic. Used by the offline test-suite only.
"""

import hashlib
import math
import re
import time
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
        try:
            from fastembed import TextEmbedding
        except ImportError as exc:  # image built with LOCAL_MODELS=false
            raise RuntimeError("fastembed is not installed in this image. Set EMBEDDING_PROVIDER=gemini, or rebuild "
                               "the Docker image with LOCAL_MODELS=true.") from exc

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


def _l2_normalize(values: Sequence[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in values)) or 1.0
    return [v / norm for v in values]


class GeminiEmbedder:
    """Google's embedding API (gemini-embedding-001).

    Nothing is loaded into the server's memory, which is what lets the backend run on a free 512 MB instance.
    Documents and queries use different task types, as the model expects. Vectors shorter than the model's
    full 3072 dimensions are re-normalized, as Google recommends for reduced dimensions.

    Indexing retries rate limits with growing waits (the free tier allows about 100 requests a minute);
    a chat question retries only once, briefly, so the person is not left waiting.
    """

    BATCH_SIZE = 20

    def __init__(self, api_key: str, model: str, dim: int, timeout_s: float = 60.0,
                 client: object | None = None) -> None:
        from google.genai import types

        self._types = types
        self.model = model
        self.name = f"gemini:{model}"
        self.dim = dim
        if client is None:
            from google import genai

            client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=int(timeout_s * 1000)))
        self._client = client

    def _call(self, texts: list[str], task_type: str, waits: Sequence[float]) -> list[list[float]]:
        from app.llm.client import is_transient, to_llm_error

        config = self._types.EmbedContentConfig(task_type=task_type, output_dimensionality=self.dim)
        for attempt in range(len(waits) + 1):
            try:
                resp = self._client.models.embed_content(model=self.model, contents=texts, config=config)
                return [_l2_normalize(e.values) for e in resp.embeddings]
            except Exception as exc:
                if attempt < len(waits) and is_transient(exc):
                    time.sleep(waits[attempt])
                    continue
                raise to_llm_error(exc, self.model) from exc
        raise AssertionError("unreachable")  # pragma: no cover

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        out: list[list[float]] = []
        items = list(texts)
        for start in range(0, len(items), self.BATCH_SIZE):
            out.extend(self._call(items[start:start + self.BATCH_SIZE], "RETRIEVAL_DOCUMENT", (5, 15, 30, 60)))
        return out

    def embed_query(self, text: str) -> list[float]:
        return self._call([text], "RETRIEVAL_QUERY", (2,))[0]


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
    if s.embedding_provider == "gemini":
        if not s.gemini_api_key:
            raise RuntimeError("EMBEDDING_PROVIDER=gemini needs GEMINI_API_KEY")
        return GeminiEmbedder(s.gemini_api_key, s.gemini_embedding_model, s.embedding_dim, s.llm_timeout_seconds)
    if s.embedding_provider == "sentence-transformers":
        return SentenceTransformerEmbedder(s.embedding_model, s.embedding_dim, s.model_cache_dir)
    return FastEmbedEmbedder(s.embedding_model, s.embedding_dim, s.model_cache_dir)


def get_embedder() -> Embedder:
    return _override or _build()
