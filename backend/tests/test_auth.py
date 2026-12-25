from app.models import User
from tests.conftest import PASSWORD, make_client, register


def test_register_sets_httponly_session_cookie_and_returns_session():
    c = make_client()
    resp = c.post("/api/v1/auth/register", json={"email": "Bob@Example.com", "full_name": "Bob",
                                                 "password": PASSWORD, "organization_name": "Bob Org"})
    assert resp.status_code == 201
    body = resp.json()
    assert body["user"]["email"] == "bob@example.com"
    assert body["role"] == "owner"
    assert body["organization"]["name"] == "Bob Org"
    cookie = resp.headers["set-cookie"]
    assert "nexus_session=" in cookie and "HttpOnly" in cookie and "SameSite=lax" in cookie
    assert c.get("/api/v1/auth/session").json()["user"]["email"] == "bob@example.com"


def test_password_is_hashed_with_argon2():
    c = make_client()
    register(c, "hash@example.com")
    from app.db.session import session_factory

    with session_factory()() as db:
        user = db.query(User).filter_by(email="hash@example.com").one()
        assert user.password_hash.startswith("$argon2id$")
        assert PASSWORD not in user.password_hash


def test_weak_password_rejected_with_consistent_error_shape():
    c = make_client()
    resp = c.post("/api/v1/auth/register", json={"email": "w@example.com", "full_name": "W",
                                                 "password": "short", "organization_name": "Org"})
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "validation_error"
    assert err["details"][0]["field"] == "password"


def test_duplicate_email_conflict():
    c = make_client()
    register(c, "dup@example.com")
    resp = make_client().post("/api/v1/auth/register", json={"email": "dup@example.com", "full_name": "D",
                                                             "password": PASSWORD, "organization_name": "Org"})
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "email_taken"


def test_login_logout_flow():
    register(make_client(), "carol@example.com")
    c = make_client()
    assert c.get("/api/v1/auth/session").status_code == 401
    bad = c.post("/api/v1/auth/login", json={"email": "carol@example.com", "password": "Wrongpass123"})
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "invalid_credentials"
    unknown = c.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": "Wrongpass123"})
    assert unknown.json()["error"]["message"] == bad.json()["error"]["message"]  # no user enumeration
    ok = c.post("/api/v1/auth/login", json={"email": "carol@example.com", "password": PASSWORD})
    assert ok.status_code == 200
    assert c.get("/api/v1/users/me").status_code == 200
    assert c.post("/api/v1/auth/logout").status_code == 204
    assert c.get("/api/v1/users/me").status_code == 401


def test_tampered_session_rejected():
    c = make_client()
    c.cookies.set("nexus_session", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.forged")
    resp = c.get("/api/v1/users/me")
    assert resp.status_code == 401


def test_login_rate_limited(monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "rate_limit_login_per_min", 3)
    c = make_client()
    codes = [c.post("/api/v1/auth/login", json={"email": "x@example.com", "password": "Nope12345A"}).status_code
             for _ in range(4)]
    assert codes[:3] == [401, 401, 401] and codes[3] == 429


def test_profile_update_and_password_change(client):
    assert client.patch("/api/v1/users/me", json={"full_name": "Alice A."}).json()["full_name"] == "Alice A."
    wrong = client.post("/api/v1/users/me/password", json={"current_password": "Wrong12345A",
                                                            "new_password": "NewPassword42x"})
    # 400, not 401: a 401 would make the browser treat the session as expired and sign the user out.
    assert wrong.status_code == 400 and wrong.json()["error"]["code"] == "invalid_credentials"
    assert client.get("/api/v1/auth/session").status_code == 200
    ok = client.post("/api/v1/users/me/password", json={"current_password": PASSWORD,
                                                         "new_password": "NewPassword42x"})
    assert ok.status_code == 200
    fresh = make_client()
    assert fresh.post("/api/v1/auth/login", json={"email": "alice@example.com",
                                                  "password": "NewPassword42x"}).status_code == 200


def test_health_endpoints():
    c = make_client()
    assert c.get("/health").json() == {"status": "ok"}
    ready = c.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json()["checks"]["database"] == "ok"
    assert ready.json()["checks"]["llm"] == "not_configured"


def test_cors_origins_accepts_comma_separated_and_json(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000, https://app.example.com")
    assert Settings().cors_origins == ["http://localhost:3000", "https://app.example.com"]
    monkeypatch.setenv("CORS_ORIGINS", '["http://localhost:3000"]')
    assert Settings().cors_origins == ["http://localhost:3000"]


def test_settings_load_from_the_shipped_env_example(tmp_path, monkeypatch):
    """backend/.env.example must be loadable as-is (regression: CORS_ORIGINS crashed startup)."""
    from pathlib import Path

    from app.core.config import Settings

    example = Path(__file__).resolve().parents[1] / ".env.example"
    for key in ("CORS_ORIGINS", "DATABASE_URL", "QDRANT_URL", "EMBEDDING_PROVIDER", "RERANKER",
                "LOCAL_STORAGE_DIR", "GEMINI_API_KEY", "JWT_SECRET", "ENVIRONMENT"):
        monkeypatch.delenv(key, raising=False)
    settings = Settings(_env_file=example)
    assert settings.cors_origins == ["http://localhost:3000"]
    assert settings.database_url.startswith("postgresql+psycopg://")
