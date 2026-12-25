"""Reciprocal Rank Fusion (RRF).

Dense cosine scores (0..1) and BM25 scores (unbounded) are on different scales, so adding them is
meaningless. RRF ignores raw scores and uses only ranks:

    RRF(d) = sum over result lists of 1 / (k + rank(d))

A chunk ranked highly by either retriever gets a large contribution; a chunk found by both gets two.
k (default 60, from Cormack et al. 2009) dampens the advantage of the very top positions.
"""

from collections.abc import Sequence


def reciprocal_rank_fusion(ranked_lists: Sequence[Sequence[str]], k: int = 60) -> list[tuple[str, float]]:
    scores: dict[str, float] = {}
    for ranked in ranked_lists:
        for rank, item_id in enumerate(ranked, start=1):
            scores[item_id] = scores.get(item_id, 0.0) + 1.0 / (k + rank)
    return sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
