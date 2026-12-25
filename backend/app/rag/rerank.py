"""Reranking.

The first-stage retrievers (vector search, BM25) score the query and each chunk *independently*,
which is fast but coarse. A cross-encoder reads the query and the chunk *together* in one forward
pass and outputs a relevance score. That is far more accurate but too slow to run over the whole
corpus, so we only rerank the ~20 fused candidates.
"""

from collections.abc import Sequence
from functools import lru_cache
from typing import Protocol

from app.core.config import get_settings


class Reranker(Protocol):
    name: str

    def score(self, query: str, documents: Sequence[str]) -> list[float]: ...


class CrossEncoderReranker:
    def __init__(self, model_name: str, cache_dir: str | None = None) -> None:
        try:
            from fastembed.rerank.cross_encoder import TextCrossEncoder
        except ImportError as exc:  # image built with LOCAL_MODELS=false
            raise RuntimeError("fastembed is not installed in this image. Set RERANKER=none, or rebuild the Docker "
                               "image with LOCAL_MODELS=true.") from exc

        self.name = model_name
        self._model = TextCrossEncoder(model_name=model_name, cache_dir=cache_dir)

    def score(self, query: str, documents: Sequence[str]) -> list[float]:
        return [float(s) for s in self._model.rerank(query, list(documents), batch_size=16)]


_override: Reranker | None = None
_disabled = False


def set_reranker(reranker: Reranker | None, *, disabled: bool = False) -> None:
    global _override, _disabled
    _override, _disabled = reranker, disabled


@lru_cache
def _build() -> Reranker | None:
    s = get_settings()
    if s.reranker == "none":
        return None
    return CrossEncoderReranker(s.reranker_model, s.model_cache_dir)


def get_reranker() -> Reranker | None:
    if _disabled:
        return None
    return _override or _build()
