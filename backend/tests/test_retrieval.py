from app.rag.bm25 import tokenize
from app.rag.fusion import reciprocal_rank_fusion
from app.rag.rerank import set_reranker
from tests.conftest import PAYMENTS_MD, RUNBOOK_MD, upload


def test_tokenizer_keeps_identifiers_and_their_parts():
    toks = tokenize("Set max_retry_attempts; see payment-service.retry and ERR_CARD_DECLINED")
    assert "max_retry_attempts" in toks and "retry" in toks and "attempts" in toks
    assert "err_card_declined" in toks and "declined" in toks
    assert "see" in toks and "and" not in toks


def test_rrf_rewards_agreement_between_retrievers():
    fused = dict(reciprocal_rank_fusion([["a", "b", "c"], ["c", "a", "d"]], k=60))
    assert fused["a"] > fused["c"] > fused["b"] > fused["d"]
    assert abs(fused["a"] - (1 / 61 + 1 / 62)) < 1e-12


def test_bm25_finds_exact_error_code(client):
    upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)
    hits = client.post("/api/v1/search", json={"query": "PAY_TIMEOUT_504", "mode": "sparse"}).json()["hits"]
    assert hits and "PAY_TIMEOUT_504" in hits[0]["text"]
    assert hits[0]["sparse_rank"] == 1 and hits[0]["dense_rank"] is None


def test_hybrid_returns_ranks_from_both_retrievers(client):
    upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)
    res = client.post("/api/v1/search", json={"query": "connection pool exhausted 503", "mode": "hybrid"}).json()
    assert res["hits"][0]["title"] == "Database runbook"
    assert res["candidates"]["dense"] > 0 and res["candidates"]["sparse"] > 0
    assert set(res["timings_ms"]) >= {"embed", "dense", "sparse"}


def test_reranker_reorders_candidates(client):
    upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)

    class PreferRunbook:
        name = "fake-cross-encoder"

        def score(self, query, documents):
            return [5.0 if "DB_POOL_SIZE" in d else -1.0 for d in documents]

    set_reranker(PreferRunbook())
    try:
        res = client.post("/api/v1/search", json={"query": "retries backoff", "rerank": True}).json()
        assert res["reranked"] is True
        assert "DB_POOL_SIZE" in res["hits"][0]["text"] and res["hits"][0]["rerank_score"] == 5.0
    finally:
        set_reranker(None)


def test_document_filter_limits_scope(client):
    pay = upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)
    res = client.post("/api/v1/search", json={"query": "pool", "document_ids": [pay["id"]]}).json()
    assert all(h["document_id"] == pay["id"] for h in res["hits"])


def test_low_rerank_scores_still_keep_the_best_few_passages(client):
    """Cross-encoder logits for relevant-but-differently-worded passages are often very negative; the
    threshold must not reduce every answer to a single source."""
    upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)

    class Pessimistic:
        name = "fake-cross-encoder"

        def score(self, query, documents):
            return [-9.0 - i for i in range(len(documents))]

    set_reranker(Pessimistic())
    try:
        res = client.post("/api/v1/search", json={"query": "connection pool", "rerank": True}).json()
        assert len(res["hits"]) == 3
    finally:
        set_reranker(None)
