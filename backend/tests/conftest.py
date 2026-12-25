"""Test fixtures.

The suite runs fully offline: SQLite instead of PostgreSQL, in-memory Qdrant, a deterministic hash embedder,
no reranker model, a scripted fake LLM and a mocked GitHub API. Real-model behaviour is covered by the
evaluation suite, not by unit tests.
"""

import json
import os
import re
import tempfile
from collections.abc import Iterator, Sequence

_tmp = tempfile.mkdtemp(prefix="nexus-test-")
os.environ.update({
    "ENVIRONMENT": "test",
    "DATABASE_URL": os.environ.get("TEST_DATABASE_URL", f"sqlite:///{_tmp}/test.db"),
    "QDRANT_URL": ":memory:",
    "EMBEDDING_PROVIDER": "hash",
    "RERANKER": "none",
    "LOCAL_STORAGE_DIR": f"{_tmp}/uploads",
    "GEMINI_API_KEY": "",
    "JWT_SECRET": "test-secret-0123456789abcdef0123456789abcdef",
    "RATE_LIMIT_LOGIN_PER_MIN": "1000",
    "RATE_LIMIT_CHAT_PER_MIN": "1000",
    "RATE_LIMIT_UPLOAD_PER_MIN": "1000",
    "RATE_LIMIT_REGISTER_PER_HOUR": "100000",
    # Most tests sign up and use the app straight away; tests/test_signup_protection.py turns this on.
    "REQUIRE_EMAIL_VERIFICATION": "false",
    "TURNSTILE_SITE_KEY": "",
    "TURNSTILE_SECRET_KEY": "",
})

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from qdrant_client import QdrantClient  # noqa: E402

from app.core.rate_limit import rate_limiter  # noqa: E402
from app.db import session as db_session  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.llm import client as llm_module  # noqa: E402
from app.llm.client import ChatTurn, LLMResult, Usage  # noqa: E402
from app.main import app  # noqa: E402
from app.rag.bm25 import bm25_index  # noqa: E402
from app.rag.vector_store import VectorStore, set_vector_store  # noqa: E402
from app.services import github as gh_service  # noqa: E402

PASSWORD = "CorrectHorse9Battery"


class FakeLLM:
    """Scripted LLM: answers from the provided sources and returns well-formed JSON for structured calls."""

    model = "fake-llm"

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []
        self.propose_issue = True

    def _json_for(self, system: str, prompt: str) -> dict:
        if "standalone search queries" in system:
            question = prompt.rsplit("Latest question:", 1)[-1].strip()
            return {"query": f"{question} payments retry policy"}
        if "SRE triaging" in system:
            return {"summary": "Checkout requests fail with 503.", "missing_information": ["Deploy diff"],
                    "search_queries": ["payments retry policy", "connection pool exhausted"]}
        if "investigation report" in system:
            return {
                "summary": "Database connection pool exhaustion likely caused 503 errors.",
                "verified_facts": [
                    {"statement": "The log shows repeated pool timeout errors.", "evidence": ["L1"]},
                    {"statement": "The deploy changed the pool size.", "evidence": []},  # must be demoted
                    {"statement": "Invented fact.", "evidence": ["X99"]},  # invalid id, must be demoted
                ],
                "hypotheses": [{"statement": "Pool too small for traffic", "confidence": "medium",
                                "evidence": ["K1", "L1"], "how_to_verify": "Check pool metrics"}],
                "recommended_actions": [{"action": "Raise pool size", "rationale": "Runbook says so",
                                         "priority": "now", "evidence": ["K1"]}],
                "missing_information": ["Traffic graph"],
                "github_issue": {"title": "Increase DB pool size", "body": "Pool exhausted under load."}
                if self.propose_issue else None,
            }
        if "evaluate a retrieval-augmented answer" in system:
            return {"claims": 2, "supported_claims": 2, "answer_relevance": 0.9, "notes": "ok"}
        if "analyse a GitHub repository" in system:
            return {"summary": "A demo service.", "tech_stack": ["Python"], "structure": [], "setup_hints": [],
                    "risks": []}
        return {}

    def complete(self, system: str, turns: Sequence[ChatTurn], *, json_mode: bool = False,
                 temperature: float | None = None) -> LLMResult:
        prompt = turns[-1].content
        self.calls.append((system[:40], prompt[:200]))
        if json_mode:
            return LLMResult(json.dumps(self._json_for(system, prompt)), self.model, Usage(120, 40))
        return LLMResult(self._answer(prompt), self.model, Usage(300, 60))

    @staticmethod
    def _answer(prompt: str) -> str:
        if "<source" not in prompt:
            return "I don't have enough information in the knowledge base."
        n = len(re.findall(r'<source id="S\d+"', prompt))
        return f"Retries use exponential backoff [S1]. See also the runbook [S{n}] and [S99]."

    def stream(self, system: str, turns: Sequence[ChatTurn], usage: Usage,
               temperature: float | None = None) -> Iterator[str]:
        text = self._answer(turns[-1].content)
        usage.prompt_tokens, usage.completion_tokens = 300, 60
        for i in range(0, len(text), 12):
            yield text[i:i + 12]


@pytest.fixture(autouse=True)
def _isolation() -> Iterator[None]:
    """Fresh database, vector store and caches for every test."""
    engine = db_session.get_engine()
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    set_vector_store(VectorStore(QdrantClient(":memory:"), "test_chunks", 384))
    bm25_index.clear()
    rate_limiter.reset()
    llm_module.set_llm(None)
    gh_service.set_transport(None)
    yield
    set_vector_store(None)


@pytest.fixture
def fake_llm() -> Iterator[FakeLLM]:
    llm = FakeLLM()
    llm_module.set_llm(llm)
    yield llm
    llm_module.set_llm(None)


def make_client() -> TestClient:
    return TestClient(app)


def register(client: TestClient, email: str, org: str = "Acme Engineering") -> dict:
    resp = client.post("/api/v1/auth/register", json={"email": email, "full_name": "Test User",
                                                      "password": PASSWORD, "organization_name": org})
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.fixture
def client() -> TestClient:
    c = make_client()
    register(c, "alice@example.com")
    return c


def upload(client: TestClient, name: str, content: bytes | str) -> dict:
    data = content.encode() if isinstance(content, str) else content
    resp = client.post("/api/v1/documents", files={"file": (name, data, "application/octet-stream")})
    assert resp.status_code == 202, resp.text
    doc = client.get(f"/api/v1/documents/{resp.json()['id']}").json()
    assert doc["status"] == "ready", doc
    return doc


PAYMENTS_MD = """# Payments API

## Retries

The payments client retries failed requests with exponential backoff. The default
max_retry_attempts is 5 and the base delay is 200 ms. Retries apply only to idempotent requests.

## Error codes

ERR_CARD_DECLINED means the issuing bank declined the card. Do not retry it.
PAY_TIMEOUT_504 means the upstream processor timed out; it is safe to retry.
"""

RUNBOOK_MD = """# Database runbook

## Connection pool exhausted

Symptom: requests fail with HTTP 503 and logs show "QueuePool limit reached" or "pool timeout".
Mitigation: raise DB_POOL_SIZE from 10 to 30 and restart the checkout service. Check for long transactions.
"""


def github_transport(created: list | None = None) -> httpx.MockTransport:
    """A fake GitHub API covering the endpoints NexusAI uses."""
    import base64

    def handler(request: httpx.Request) -> httpx.Response:
        path, method = request.url.path, request.method
        if request.headers.get("authorization") != "Bearer ghp_testtoken_1234567890abcdef":
            return httpx.Response(401, json={"message": "Bad credentials"})
        if path == "/user":
            return httpx.Response(200, json={"login": "octo"}, headers={"x-oauth-scopes": "repo"})
        if path == "/user/repos":
            return httpx.Response(200, json=[{"full_name": "acme/checkout", "private": True, "language": "Python",
                                              "description": "Checkout", "updated_at": "2026-12-01T00:00:00Z",
                                              "html_url": "https://github.com/acme/checkout"}])
        if path == "/repos/acme/checkout":
            return httpx.Response(200, json={"full_name": "acme/checkout", "default_branch": "main",
                                             "private": True, "language": "Python", "description": "Checkout",
                                             "html_url": "https://github.com/acme/checkout"})
        if path == "/repos/acme/checkout/contents/":
            return httpx.Response(200, json=[{"name": "README.md", "path": "README.md", "type": "file", "size": 40},
                                             {"name": "src", "path": "src", "type": "dir", "size": 0}])
        if path in ("/repos/acme/checkout/contents/README.md", "/repos/acme/checkout/contents/src/app.py"):
            content = b"# Checkout\nRun with make dev.\n"
            return httpx.Response(200, json={"type": "file", "path": path.split("contents/")[1], "sha": "abc",
                                             "size": len(content), "encoding": "base64",
                                             "content": base64.b64encode(content).decode()})
        if path == "/repos/acme/checkout/contents/docs":
            return httpx.Response(404, json={"message": "Not Found"})
        if path == "/repos/acme/checkout/readme":
            return httpx.Response(200, json={"content": base64.b64encode(b"# Checkout service").decode()})
        if path == "/repos/acme/checkout/languages":
            return httpx.Response(200, json={"Python": 1000})
        if path == "/repos/acme/checkout/commits":
            return httpx.Response(200, json=[{"sha": "deadbeef0123456789", "html_url": "u",
                                              "commit": {"message": "Reduce DB pool size to 10",
                                                         "author": {"name": "Bob", "date": "2026-12-20"}}}])
        if path.startswith("/repos/acme/checkout/commits/"):
            return httpx.Response(200, json={"sha": "deadbeef", "html_url": "u", "stats": {"total": 2},
                                             "commit": {"message": "Reduce pool", "author": {"name": "Bob"}},
                                             "files": [{"filename": "settings.py", "status": "modified",
                                                        "additions": 1, "deletions": 1, "patch": "-30\n+10"}]})
        if path == "/repos/acme/checkout/issues" and method == "GET":
            return httpx.Response(200, json=[{"number": 7, "title": "Slow checkout", "state": "open",
                                              "user": {"login": "bob"}, "labels": [], "comments": 1},
                                             {"number": 8, "title": "PR", "state": "open", "pull_request": {}}])
        if path == "/repos/acme/checkout/issues" and method == "POST":
            body = json.loads(request.content)
            if created is not None:
                created.append(body)
            return httpx.Response(201, json={"number": 42, "title": body["title"],
                                             "html_url": "https://github.com/acme/checkout/issues/42"})
        if path == "/search/code":
            return httpx.Response(200, json={"total_count": 1, "items": [
                {"name": "app.py", "path": "src/app.py", "html_url": "u"}]})
        return httpx.Response(404, json={"message": "Not Found"})

    return httpx.MockTransport(handler)
