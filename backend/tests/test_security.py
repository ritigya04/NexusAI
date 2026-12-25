"""Abuse protection: rate limits with Retry-After, request size limits, IP spoofing, headers."""

import pytest
from starlette.requests import Request

from app.api.deps import _client_ip
from app.core.config import get_settings
from app.core.errors import RateLimitError
from app.core.rate_limit import RateLimiter
from tests.conftest import PAYMENTS_MD, upload


def test_retry_after_is_the_time_until_a_slot_frees():
    limiter = RateLimiter()
    limiter.check("k", 2, window_seconds=30)
    limiter.check("k", 2, window_seconds=30)
    with pytest.raises(RateLimitError) as exc:
        limiter.check("k", 2, window_seconds=30)
    assert 1 <= exc.value.retry_after <= 30


def test_rate_limited_response_carries_retry_after_header(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_search_per_min", 2)
    for _ in range(2):
        assert client.post("/api/v1/search", json={"query": "retries"}).status_code == 200
    resp = client.post("/api/v1/search", json={"query": "retries"})
    assert resp.status_code == 429
    assert resp.json()["error"]["code"] == "rate_limited"
    assert 1 <= int(resp.headers["Retry-After"]) <= 60


def test_investigations_are_limited_per_user(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_investigate_per_min", 1)
    inc = client.post("/api/v1/incidents", json={"title": "Checkout down", "severity": "sev2"}).json()
    assert client.post(f"/api/v1/incidents/{inc['id']}/investigate").status_code == 202
    assert client.post(f"/api/v1/incidents/{inc['id']}/investigate").status_code == 429


def test_evaluation_runs_are_limited_per_organization(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_eval_org_per_hour", 1)
    body = {"name": "Rate check", "items": [{"question": "What is the retry policy?", "expected_documents": ["x"]}]}
    assert client.post("/api/v1/evaluations/runs", json=body).status_code == 202
    assert client.post("/api/v1/evaluations/runs", json=body).status_code == 429


def test_oversized_json_body_is_rejected_before_parsing(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_json_body_kb", 1)
    resp = client.post("/api/v1/incidents", json={"title": "Big", "severity": "sev3", "logs": "x" * 5000})
    assert resp.status_code == 413
    assert resp.json()["error"]["code"] == "payload_too_large"


def test_oversized_upload_is_rejected(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_upload_mb", 1)
    resp = client.post("/api/v1/documents", files={"file": ("big.md", b"# x\n" + b"a" * (2 * 1024 * 1024), "text/markdown")})
    assert resp.status_code == 413


def test_normal_upload_still_works(client):
    assert upload(client, "payments.md", PAYMENTS_MD)["status"] == "ready"


def _request(peer: str, forwarded: str | None) -> Request:
    headers = [(b"x-forwarded-for", forwarded.encode())] if forwarded else []
    return Request({"type": "http", "headers": headers, "client": (peer, 1234)})


def test_forwarded_for_from_the_internet_is_ignored():
    # A client connecting directly cannot choose its rate-limit identity with a forged header.
    assert _client_ip(_request("8.8.8.8", "1.2.3.4")) == "8.8.8.8"


def test_forwarded_for_through_our_proxy_uses_the_rightmost_public_hop():
    # Behind our proxy, a forged left-most entry is ignored; the hop the proxy appended wins.
    assert _client_ip(_request("10.0.0.5", "1.2.3.4, 9.9.9.9")) == "9.9.9.9"
    assert _client_ip(_request("127.0.0.1", "9.9.9.9, 10.0.0.2")) == "9.9.9.9"
    assert _client_ip(_request("127.0.0.1", "127.0.0.1")) == "127.0.0.1"


def test_security_headers_on_api_responses(client):
    resp = client.get("/api/v1/auth/session")
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert "default-src 'none'" in resp.headers["content-security-policy"]


def test_errors_do_not_leak_internals(client):
    resp = client.get("/api/v1/documents/not-a-uuid")
    assert resp.status_code == 422
    assert "Traceback" not in resp.text and "sqlalchemy" not in resp.text.lower()


def test_401_is_reserved_for_invalid_sessions():
    """The browser signs the user out on 401 with code "unauthenticated"; a missing or forged session is
    the only thing that may produce it (login failures use 401 too, but only under /auth/)."""
    from tests.conftest import make_client

    fresh = make_client()
    resp = fresh.get("/api/v1/users/me")
    assert resp.status_code == 401 and resp.json()["error"]["code"] == "unauthenticated"
    fresh.cookies.set("nexus_session", "forged.token.value")
    resp = fresh.get("/api/v1/users/me")
    assert resp.status_code == 401 and resp.json()["error"]["code"] == "unauthenticated"
