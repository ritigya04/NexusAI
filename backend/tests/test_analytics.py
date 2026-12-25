"""Owner analytics, trusted Worker headers and the Gemini embedder."""

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import session_factory
from app.models import AnalyticsEvent
from app.services import analytics
from tests.conftest import make_client, register

IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
          "Version/18.1 Mobile/15E148 Safari/604.1")
ANDROID = ("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 "
           "Mobile Safari/537.36")
WINDOWS = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 "
           "Safari/537.36 Edg/131.0.0.0")
SECRET = "proxy-secret-0123456789abcdef0123456789"


@pytest.fixture
def owner(monkeypatch):
    monkeypatch.setattr(get_settings(), "owner_emails", ["owner@example.com"])
    c = make_client()
    register(c, "owner@example.com")
    return c


@pytest.fixture
def proxy_secret(monkeypatch):
    monkeypatch.setattr(get_settings(), "proxy_shared_secret", SECRET)


def _send(c, ua, ip, events, **headers):
    return c.post("/api/v1/analytics/events", json={"events": events},
                  headers={"user-agent": ua, "x-nexus-proxy-secret": SECRET, "x-nexus-client-ip": ip, **headers})


def _events():
    with session_factory()() as db:
        return list(db.scalars(select(AnalyticsEvent)))


def _clear():
    with session_factory()() as db:
        db.query(AnalyticsEvent).delete()
        db.commit()


def test_classify_user_agents():
    assert analytics.classify_user_agent(IPHONE) == ("phone", "ios", "safari")
    assert analytics.classify_user_agent(ANDROID) == ("phone", "android", "chrome")
    assert analytics.classify_user_agent(WINDOWS) == ("desktop", "windows", "edge")
    assert analytics.is_bot("Mozilla/5.0 (compatible; Googlebot/2.1)")
    assert analytics.is_bot("")


def test_referrer_labels_and_paths():
    assert analytics.referrer_label("www.linkedin.com") == "LinkedIn"
    assert analytics.referrer_label("lnkd.in") == "LinkedIn"
    assert analytics.referrer_label("www.google.co.in") == "Google"
    assert analytics.referrer_label("l.instagram.com") == "Instagram"
    assert analytics.referrer_label("blog.example.org") == "blog.example.org"
    assert analytics.referrer_label("<script>") is None
    assert analytics.referrer_label(None) is None
    assert analytics.normalize_path("/incidents/3f2a1b9c-1d2e-4f50-9a8b-7c6d5e4f3a21?x=1") == "/incidents/:id"
    assert analytics.normalize_path("https://evil.example/") is None


def test_collect_stores_no_raw_ip_or_user_agent(proxy_secret):
    _clear()
    c = make_client()
    resp = _send(c, IPHONE, "49.36.10.20", [{"name": "page_view", "path": "/", "session_id": "abc123",
                                             "referrer": "www.linkedin.com"}], **{"x-nexus-country": "IN"})
    assert resp.status_code == 204
    [e] = _events()
    assert (e.os, e.device, e.browser, e.country, e.referrer, e.path) == ("ios", "phone", "safari", "IN", "LinkedIn", "/")
    stored = " ".join(str(v) for v in vars(e).values())
    assert "49.36.10.20" not in stored and "iPhone OS" not in stored
    assert len(e.visitor) == 32


def test_browser_classification_wins_for_ipad_in_desktop_mode(proxy_secret):
    _clear()
    mac_ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15"
    _send(make_client(), mac_ua, "49.36.10.21", [{"name": "page_view", "path": "/", "session_id": "s1",
                                                  "os": "ipados", "device": "tablet", "browser": "safari"}])
    [e] = _events()
    assert (e.os, e.device) == ("ipados", "tablet")


def test_dnt_bots_owner_pages_and_bad_values_are_not_recorded(proxy_secret):
    _clear()
    c = make_client()
    _send(c, IPHONE, "1.1.1.1", [{"name": "page_view", "path": "/"}], dnt="1")
    _send(c, IPHONE, "1.1.1.1", [{"name": "page_view", "path": "/"}], **{"sec-gpc": "1"})
    _send(c, "Googlebot/2.1", "1.1.1.1", [{"name": "page_view", "path": "/"}])
    _send(c, IPHONE, "1.1.1.1", [{"name": "page_view", "path": "/owner/insights"}])
    assert _events() == []
    bad = _send(c, IPHONE, "1.1.1.1", [{"name": "purchase", "path": "/"}])
    assert bad.status_code == 422
    too_many = _send(c, IPHONE, "1.1.1.1", [{"name": "page_view", "path": "/"}] * 21)
    assert too_many.status_code == 422


def test_spoofed_country_and_ip_headers_are_ignored_without_the_secret(proxy_secret):
    _clear()
    c = make_client()
    c.post("/api/v1/analytics/events", json={"events": [{"name": "page_view", "path": "/"}]},
           headers={"user-agent": IPHONE, "x-nexus-client-ip": "8.8.8.8", "x-nexus-country": "US",
                    "x-nexus-proxy-secret": "wrong"})
    [e] = _events()
    assert e.country is None


def test_trusted_client_ip_drives_rate_limits(proxy_secret):
    from app.core.rate_limit import rate_limiter

    rate_limiter.reset()
    c = make_client()
    # 120 per minute per visitor IP; a different visitor behind the same Worker is not affected.
    for _ in range(120):
        assert _send(c, IPHONE, "9.9.9.9", [{"name": "page_view", "path": "/"}]).status_code == 204
    assert _send(c, IPHONE, "9.9.9.9", [{"name": "page_view", "path": "/"}]).status_code == 429
    assert _send(c, IPHONE, "8.8.4.4", [{"name": "page_view", "path": "/"}]).status_code == 204
    rate_limiter.reset()


def test_insights_are_owner_only(owner, monkeypatch):
    member = make_client()
    register(member, "member@example.com")
    assert member.get("/api/v1/owner/insights").status_code == 404
    assert make_client().get("/api/v1/owner/insights").status_code == 404
    assert member.get("/api/v1/auth/session").json()["is_owner"] is False
    assert owner.get("/api/v1/auth/session").json()["is_owner"] is True
    assert owner.get("/api/v1/owner/insights?days=7").status_code == 200


def test_insights_numbers(owner, proxy_secret):
    _clear()
    visitor = make_client()
    _send(visitor, IPHONE, "49.36.1.1", [{"name": "page_view", "path": "/", "session_id": "v1",
                                          "referrer": "www.linkedin.com"},
                                         {"name": "page_view", "path": "/features", "session_id": "v1"}],
          **{"x-nexus-country": "IN"})
    _send(visitor, WINDOWS, "49.36.1.2", [{"name": "page_view", "path": "/", "session_id": "v2"}])
    # The owner's own visits are not counted.
    _send(owner, WINDOWS, "49.36.1.3", [{"name": "page_view", "path": "/dashboard", "session_id": "o1"}])

    data = owner.get("/api/v1/owner/insights?days=30").json()
    assert data["visitors"]["unique"] == 2
    assert data["visitors"]["visits"] == 2
    assert data["visitors"]["page_views"] == 3
    assert data["visitors"]["new"] == 2
    labels = {r["label"]: r["count"] for r in data["os"]}
    assert labels == {"iPhone (iOS)": 1, "Windows": 1}
    assert {r["label"]: r["count"] for r in data["referrers"]} == {"LinkedIn": 1, "Direct or unknown": 1}
    assert data["countries"][0]["label"] in ("IN", "Unknown")
    assert data["product"]["signups"] >= 1
    assert data["funnel"][0]["label"] == "Visited the site"
    assert len(data["daily"]) == 30


def test_gemini_embedder_batches_normalizes_and_uses_task_types():
    from app.rag.embeddings import GeminiEmbedder

    calls = []

    class FakeModels:
        def embed_content(self, model, contents, config):
            calls.append((model, len(contents), config.task_type, config.output_dimensionality))
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[3.0, 4.0]) for _ in contents])

    emb = GeminiEmbedder("key", "gemini-embedding-001", 2, client=SimpleNamespace(models=FakeModels()))
    vectors = emb.embed_documents([f"chunk {i}" for i in range(45)])
    assert len(vectors) == 45 and vectors[0] == [0.6, 0.8]
    assert [c[1] for c in calls] == [20, 20, 5]
    assert {c[2] for c in calls} == {"RETRIEVAL_DOCUMENT"}
    assert emb.embed_query("q") == [0.6, 0.8]
    assert calls[-1][2] == "RETRIEVAL_QUERY" and calls[-1][3] == 2


def test_gemini_embedder_retries_rate_limits(monkeypatch):
    from app.rag import embeddings as emb_module
    from app.rag.embeddings import GeminiEmbedder

    monkeypatch.setattr(emb_module.time, "sleep", lambda _s: None)

    class RateLimited(Exception):
        code = 429

    attempts = {"n": 0}

    class FakeModels:
        def embed_content(self, model, contents, config):
            attempts["n"] += 1
            if attempts["n"] < 3:
                raise RateLimited("quota")
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[1.0, 0.0]) for _ in contents])

    emb = GeminiEmbedder("key", "m", 2, client=SimpleNamespace(models=FakeModels()))
    assert emb.embed_documents(["a"]) == [[1.0, 0.0]]
    assert attempts["n"] == 3


def test_database_storage_keeps_originals_for_reprocessing():
    """STORAGE_BACKEND=database: originals survive a wiped disk, so reprocess and reindex still work."""
    from app.integrations.storage import DatabaseStorage, set_storage
    from app.models import StoredFile
    from tests.conftest import PAYMENTS_MD, upload

    set_storage(DatabaseStorage())
    try:
        c = make_client()
        register(c, "dbstore@example.com")
        doc = upload(c, "payments.md", PAYMENTS_MD)
        with session_factory()() as db:
            row = db.scalar(select(StoredFile))
            assert row is not None and row.size == len(PAYMENTS_MD.encode())
        assert c.post(f"/api/v1/documents/{doc['id']}/reprocess").status_code == 202
        assert c.get(f"/api/v1/documents/{doc['id']}").json()["status"] == "ready"
        assert c.delete(f"/api/v1/documents/{doc['id']}").status_code == 204
        with session_factory()() as db:
            assert db.scalar(select(StoredFile)) is None
    finally:
        set_storage(None)
