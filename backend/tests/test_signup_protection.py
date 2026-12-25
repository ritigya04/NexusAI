"""Sign-up protection: emailed verification code, temporary-email block, Turnstile and the hourly IP limit."""

import re
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import session_factory
from app.models import Organization, PendingSignup, User
from app.services import email, signup_guard
from tests.conftest import PASSWORD, make_client

FORM = {"full_name": "Asha", "password": PASSWORD, "organization_name": "Asha Org"}


@pytest.fixture
def verification(monkeypatch):
    monkeypatch.setattr(get_settings(), "require_email_verification", True)


def _code(address: str) -> str:
    msg = next(m for m in reversed(email.outbox) if m.to == address)
    return re.search(r"sign-up code is (\d{6})", msg.text).group(1)


def _count(model) -> int:
    with session_factory()() as db:
        return len(list(db.scalars(select(model))))


def test_signup_creates_nothing_until_the_code_is_entered(verification):
    c = make_client()
    resp = c.post("/api/v1/auth/register", json={**FORM, "email": "Asha@Example.com"})
    assert resp.status_code == 202
    assert resp.json()["status"] == "verification_required" and resp.json()["email"] == "asha@example.com"
    assert "set-cookie" not in resp.headers  # no session yet
    assert _count(User) == 0 and _count(Organization) == 0 and _count(PendingSignup) == 1
    assert c.get("/api/v1/auth/session").status_code == 401

    done = c.post("/api/v1/auth/register/verify", json={"email": "asha@example.com", "code": _code("asha@example.com")})
    assert done.status_code == 201
    assert done.json()["organization"]["name"] == "Asha Org" and done.json()["role"] == "owner"
    assert "nexus_session=" in done.headers["set-cookie"]
    assert c.get("/api/v1/auth/session").status_code == 200
    with session_factory()() as db:
        user = db.scalar(select(User))
        assert user.email_verified_at is not None and user.password_hash.startswith("$argon2id$")
    assert _count(PendingSignup) == 0
    # The password from the form works afterwards.
    assert make_client().post("/api/v1/auth/login", json={"email": "asha@example.com", "password": PASSWORD}).status_code == 200


def test_someone_else_cannot_take_an_address_by_signing_up_with_it(verification):
    # An impostor starts a sign-up with Asha's address but can't read her inbox.
    make_client().post("/api/v1/auth/register", json={**FORM, "email": "asha@example.com", "full_name": "Impostor"})
    impostor_code = _code("asha@example.com")
    # The real owner signs up later: that replaces the pending sign-up and the impostor's code dies.
    owner = make_client()
    assert owner.post("/api/v1/auth/register", json={**FORM, "email": "asha@example.com"}).status_code == 202
    real_code = _code("asha@example.com")
    if impostor_code != real_code:
        stale = make_client().post("/api/v1/auth/register/verify", json={"email": "asha@example.com", "code": impostor_code})
        assert stale.status_code == 400
    assert owner.post("/api/v1/auth/register/verify", json={"email": "asha@example.com", "code": real_code}).status_code == 201
    with session_factory()() as db:
        assert db.scalar(select(User)).full_name == "Asha"


def test_wrong_codes_are_limited_and_resend_issues_a_new_code(verification):
    c = make_client()
    c.post("/api/v1/auth/register", json={**FORM, "email": "tries@example.com"})
    real = _code("tries@example.com")
    wrong = "000000" if real != "000000" else "111111"
    for _ in range(get_settings().login_code_max_attempts):
        assert c.post("/api/v1/auth/register/verify", json={"email": "tries@example.com", "code": wrong}).status_code == 400
    assert c.post("/api/v1/auth/register/verify", json={"email": "tries@example.com", "code": real}).status_code == 400
    assert c.post("/api/v1/auth/register/resend", json={"email": "tries@example.com"}).status_code == 202
    fresh = _code("tries@example.com")
    assert c.post("/api/v1/auth/register/verify", json={"email": "tries@example.com", "code": fresh}).status_code == 201


def test_resend_for_unknown_email_answers_the_same():
    resp = make_client().post("/api/v1/auth/register/resend", json={"email": "nobody@example.com"})
    assert resp.status_code == 202


def test_expired_pending_signup_is_refused_and_purged(verification):
    make_client().post("/api/v1/auth/register", json={**FORM, "email": "late@example.com"})
    code = _code("late@example.com")
    with session_factory()() as db:
        row = db.scalar(select(PendingSignup))
        row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    assert make_client().post("/api/v1/auth/register/verify", json={"email": "late@example.com", "code": code}).status_code == 400
    make_client().post("/api/v1/auth/register", json={**FORM, "email": "other@example.com"})
    with session_factory()() as db:
        assert [r.email for r in db.scalars(select(PendingSignup))] == ["other@example.com"]


def test_login_before_verifying_says_to_finish_signing_up(verification):
    make_client().post("/api/v1/auth/register", json={**FORM, "email": "half@example.com"})
    right = make_client().post("/api/v1/auth/login", json={"email": "half@example.com", "password": PASSWORD})
    assert right.status_code == 403 and right.json()["error"]["code"] == "email_not_verified"
    # With a wrong password nothing about the pending sign-up is revealed.
    wrong = make_client().post("/api/v1/auth/login", json={"email": "half@example.com", "password": "Wrong12345Pass"})
    assert wrong.status_code == 401 and wrong.json()["error"]["code"] == "invalid_credentials"


def test_existing_account_still_conflicts(verification):
    c = make_client()
    c.post("/api/v1/auth/register", json={**FORM, "email": "dup@example.com"})
    c.post("/api/v1/auth/register/verify", json={"email": "dup@example.com", "code": _code("dup@example.com")})
    again = make_client().post("/api/v1/auth/register", json={**FORM, "email": "dup@example.com"})
    assert again.status_code == 409 and again.json()["error"]["code"] == "email_taken"


def test_without_an_email_provider_signup_is_immediate(verification, monkeypatch):
    monkeypatch.setattr(get_settings(), "email_provider", "disabled")
    assert get_settings().signup_verification_required is False
    resp = make_client().post("/api/v1/auth/register", json={**FORM, "email": "direct@example.com"})
    assert resp.status_code == 201 and "nexus_session=" in resp.headers["set-cookie"]


def test_email_code_sign_in_marks_old_accounts_verified():
    c = make_client()
    c.post("/api/v1/auth/register", json={**FORM, "email": "old@example.com"})  # verification off: unverified
    with session_factory()() as db:
        assert db.scalar(select(User)).email_verified_at is None
    c.post("/api/v1/auth/code/request", json={"email": "old@example.com"})
    code = re.search(r"sign-in code is (\d{6})", next(m for m in reversed(email.outbox) if m.to == "old@example.com").text).group(1)
    c.post("/api/v1/auth/code/verify", json={"email": "old@example.com", "code": code})
    with session_factory()() as db:
        assert db.scalar(select(User)).email_verified_at is not None


# --- Temporary email domains ---------------------------------------------------------------------------

def test_disposable_domains_are_detected():
    assert signup_guard.is_disposable("x@mailinator.com")
    assert signup_guard.is_disposable("x@YOPMAIL.com")
    assert signup_guard.is_disposable("x@sub.mailinator.com")  # parent domain match
    assert not signup_guard.is_disposable("x@gmail.com")
    assert not signup_guard.is_disposable("x@outlook.com")
    assert not signup_guard.is_disposable("x@example.com")
    assert len(signup_guard.disposable_domains()) > 10_000


def test_signup_with_temporary_email_is_rejected(verification):
    resp = make_client().post("/api/v1/auth/register", json={**FORM, "email": "bot@mailinator.com"})
    assert resp.status_code == 400 and resp.json()["error"]["code"] == "disposable_email"
    assert _count(PendingSignup) == 0


def test_disposable_block_can_be_turned_off(monkeypatch):
    monkeypatch.setattr(get_settings(), "block_disposable_emails", False)
    assert make_client().post("/api/v1/auth/register", json={**FORM, "email": "ok@mailinator.com"}).status_code == 201


# --- Turnstile -----------------------------------------------------------------------------------------

@pytest.fixture
def turnstile(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "turnstile_site_key", "1x00000000000000000000AA")
    monkeypatch.setattr(s, "turnstile_secret_key", "1x0000000000000000000000000000000AA")
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        form = dict(httpx.QueryParams(request.content.decode()))
        seen.append(form)
        return httpx.Response(200, json={"success": form.get("response") == "good-token",
                                         "error-codes": [] if form.get("response") == "good-token" else ["invalid-input-response"]})

    signup_guard.set_transport(httpx.MockTransport(handler))
    yield seen
    signup_guard.set_transport(None)


def test_options_expose_only_the_public_site_key(turnstile):
    opts = make_client().get("/api/v1/auth/options").json()
    assert opts["turnstile_site_key"] == "1x00000000000000000000AA"
    assert "secret" not in str(opts).lower() and "0000000000000000000000000000000AA" not in str(opts)


def test_turnstile_token_required_and_verified(turnstile):
    c = make_client()
    missing = c.post("/api/v1/auth/register", json={**FORM, "email": "t1@example.com"})
    assert missing.status_code == 400 and missing.json()["error"]["code"] == "turnstile_required"
    bad = c.post("/api/v1/auth/register", json={**FORM, "email": "t1@example.com", "turnstile_token": "forged"})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "turnstile_failed"
    good = c.post("/api/v1/auth/register", json={**FORM, "email": "t1@example.com", "turnstile_token": "good-token"})
    assert good.status_code == 201
    assert turnstile[-1]["secret"] == "1x0000000000000000000000000000000AA" and "remoteip" in turnstile[-1]


def test_turnstile_outage_fails_closed(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "turnstile_site_key", "site")
    monkeypatch.setattr(s, "turnstile_secret_key", "secret")

    def down(_request):
        raise httpx.ConnectError("unreachable")

    signup_guard.set_transport(httpx.MockTransport(down))
    try:
        resp = make_client().post("/api/v1/auth/register", json={**FORM, "email": "t2@example.com", "turnstile_token": "x"})
        assert resp.status_code == 503 and resp.json()["error"]["code"] == "turnstile_unavailable"
    finally:
        signup_guard.set_transport(None)


# --- Hourly sign-up limit per IP ------------------------------------------------------------------------

def test_signups_per_ip_are_limited_per_hour(monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_register_per_hour", 3)
    c = make_client()
    codes = [c.post("/api/v1/auth/register", json={**FORM, "email": f"ip{i}@example.com"}).status_code for i in range(4)]
    assert codes == [201, 201, 201, 429]
    blocked = c.post("/api/v1/auth/register", json={**FORM, "email": "ip9@example.com"})
    assert int(blocked.headers["retry-after"]) > 60  # the hourly window, not the per-minute one
