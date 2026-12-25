"""Password reset links and email sign-in codes."""

import re
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import session_factory
from app.models import AuthCode
from app.services import email
from tests.conftest import PASSWORD, make_client, register

NEW_PASSWORD = "BrandNew7Password"


def _last_email_to(address: str) -> email.EmailMessage:
    return next(m for m in reversed(email.outbox) if m.to == address)


def _reset_token(address: str) -> str:
    return re.search(r"#token=([A-Za-z0-9_\-]+)", _last_email_to(address).text).group(1)


def _code(address: str) -> str:
    return re.search(r"code is (\d{6})", _last_email_to(address).text).group(1)


def test_options_report_email_sign_in():
    opts = make_client().get("/api/v1/auth/options").json()
    assert opts["email_sign_in"] is True and opts["turnstile_site_key"] is None


def test_forgot_password_gives_same_answer_for_unknown_email():
    c = make_client()
    register(c, "known@example.com")
    before = len(email.outbox)
    known = make_client().post("/api/v1/auth/password/forgot", json={"email": "known@example.com"})
    unknown = make_client().post("/api/v1/auth/password/forgot", json={"email": "nobody@example.com"})
    assert known.status_code == unknown.status_code == 202
    assert known.json() == unknown.json()
    assert len(email.outbox) == before + 1  # only the real account got an email
    assert _last_email_to("known@example.com").subject == "Reset your NexusAI password"


def test_reset_link_uses_fragment_and_stores_only_a_hash():
    c = make_client()
    register(c, "frag@example.com")
    make_client().post("/api/v1/auth/password/forgot", json={"email": "frag@example.com"})
    msg = _last_email_to("frag@example.com")
    assert f"{get_settings().frontend_origin}/reset-password#token=" in msg.text
    token = _reset_token("frag@example.com")
    with session_factory()() as db:
        hashes = list(db.scalars(select(AuthCode.code_hash)))
    assert token not in hashes and all(token not in h for h in hashes)


def test_reset_changes_password_signs_out_everywhere_and_works_once():
    old_session = make_client()
    register(old_session, "reset@example.com")
    assert old_session.get("/api/v1/auth/session").status_code == 200

    make_client().post("/api/v1/auth/password/forgot", json={"email": "reset@example.com"})
    token = _reset_token("reset@example.com")
    resp = make_client().post("/api/v1/auth/password/reset", json={"token": token, "password": NEW_PASSWORD})
    assert resp.status_code == 200
    assert _last_email_to("reset@example.com").subject == "Your NexusAI password was changed"

    # The session from before the reset no longer works.
    assert old_session.get("/api/v1/auth/session").status_code == 401
    # Old password fails, new password works.
    c = make_client()
    assert c.post("/api/v1/auth/login", json={"email": "reset@example.com", "password": PASSWORD}).status_code == 401
    assert c.post("/api/v1/auth/login", json={"email": "reset@example.com", "password": NEW_PASSWORD}).status_code == 200
    assert c.get("/api/v1/auth/session").status_code == 200
    # The same link cannot be used twice.
    again = make_client().post("/api/v1/auth/password/reset", json={"token": token, "password": "Another9Password"})
    assert again.status_code == 400 and again.json()["error"]["code"] == "invalid_token"


def test_new_reset_link_cancels_the_previous_one():
    register(make_client(), "twice@example.com")
    make_client().post("/api/v1/auth/password/forgot", json={"email": "twice@example.com"})
    first = _reset_token("twice@example.com")
    make_client().post("/api/v1/auth/password/forgot", json={"email": "twice@example.com"})
    second = _reset_token("twice@example.com")
    assert first != second
    r1 = make_client().post("/api/v1/auth/password/reset", json={"token": first, "password": NEW_PASSWORD})
    assert r1.status_code == 400
    r2 = make_client().post("/api/v1/auth/password/reset", json={"token": second, "password": NEW_PASSWORD})
    assert r2.status_code == 200


def test_expired_reset_link_is_rejected():
    register(make_client(), "expired@example.com")
    make_client().post("/api/v1/auth/password/forgot", json={"email": "expired@example.com"})
    token = _reset_token("expired@example.com")
    with session_factory()() as db:
        for row in db.scalars(select(AuthCode)):
            row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    resp = make_client().post("/api/v1/auth/password/reset", json={"token": token, "password": NEW_PASSWORD})
    assert resp.status_code == 400


def test_reset_enforces_password_rules():
    register(make_client(), "weak@example.com")
    make_client().post("/api/v1/auth/password/forgot", json={"email": "weak@example.com"})
    resp = make_client().post("/api/v1/auth/password/reset",
                              json={"token": _reset_token("weak@example.com"), "password": "short"})
    assert resp.status_code == 422


def test_sign_in_with_emailed_code():
    register(make_client(), "code@example.com")
    c = make_client()
    assert c.post("/api/v1/auth/code/request", json={"email": "code@example.com"}).status_code == 202
    code = _code("code@example.com")
    resp = c.post("/api/v1/auth/code/verify", json={"email": "code@example.com", "code": code})
    assert resp.status_code == 200
    assert resp.json()["user"]["email"] == "code@example.com"
    assert "nexus_session=" in resp.headers["set-cookie"]
    assert c.get("/api/v1/auth/session").status_code == 200
    # A code works once.
    again = make_client().post("/api/v1/auth/code/verify", json={"email": "code@example.com", "code": code})
    assert again.status_code == 400


def test_wrong_codes_are_limited_and_never_return_401():
    register(make_client(), "brute@example.com")
    c = make_client()
    c.post("/api/v1/auth/code/request", json={"email": "brute@example.com"})
    real = _code("brute@example.com")
    wrong = "000000" if real != "000000" else "111111"
    for _ in range(get_settings().login_code_max_attempts):
        resp = c.post("/api/v1/auth/code/verify", json={"email": "brute@example.com", "code": wrong})
        assert resp.status_code == 400  # 401 would make the frontend think the session expired
    # After too many wrong tries even the right code is refused; a new code is needed.
    resp = c.post("/api/v1/auth/code/verify", json={"email": "brute@example.com", "code": real})
    assert resp.status_code == 400


def test_code_for_unknown_email_fails_like_a_wrong_code():
    c = make_client()
    assert c.post("/api/v1/auth/code/request", json={"email": "ghost@example.com"}).status_code == 202
    resp = c.post("/api/v1/auth/code/verify", json={"email": "ghost@example.com", "code": "123456"})
    assert resp.status_code == 400 and resp.json()["error"]["code"] == "invalid_code"


def test_emails_per_address_are_rate_limited():
    register(make_client(), "limit@example.com")
    limit = get_settings().rate_limit_email_per_hour
    codes = [make_client().post("/api/v1/auth/password/forgot", json={"email": "limit@example.com"}).status_code
             for _ in range(limit + 1)]
    assert codes[:limit] == [202] * limit and codes[-1] == 429


def test_login_audit_records_the_method():
    from app.models import AuditLog

    register(make_client(), "method@example.com")
    c = make_client()
    c.post("/api/v1/auth/login", json={"email": "method@example.com", "password": PASSWORD})
    c.post("/api/v1/auth/code/request", json={"email": "method@example.com"})
    c.post("/api/v1/auth/code/verify", json={"email": "method@example.com", "code": _code("method@example.com")})
    with session_factory()() as db:
        methods = [r.details.get("method") for r in db.scalars(select(AuditLog).where(AuditLog.action == "user.login"))
                   if r.details]
    assert "password" in methods and "code" in methods


def test_email_disabled_in_production_console_mode(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "environment", "production")
    assert s.email_enabled is False  # console provider never prints links or codes in production
    resp = make_client().post("/api/v1/auth/password/forgot", json={"email": "x@example.com"})
    assert resp.status_code == 503 and resp.json()["error"]["code"] == "email_not_configured"
    opts = make_client().get("/api/v1/auth/options").json()
    assert opts["email_sign_in"] is False and opts["signup_verification"] is False
