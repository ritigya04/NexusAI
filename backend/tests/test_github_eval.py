from app.db.session import session_factory
from app.models import GithubConnection
from app.services import github as gh_service
from tests.conftest import PAYMENTS_MD, RUNBOOK_MD, github_transport, make_client, register, upload

TOKEN = "ghp_testtoken_1234567890abcdef"


def test_github_not_connected_is_explicit(client):
    assert client.get("/api/v1/github/status").json() == {"connected": False, "github_login": None,
                                                          "token_hint": None, "scopes": None,
                                                          "connected_at": None}
    r = client.get("/api/v1/github/available-repositories")
    assert r.status_code == 503 and r.json()["error"]["code"] == "github_not_connected"


def test_github_connect_rejects_bad_token(client):
    gh_service.set_transport(github_transport())
    r = client.put("/api/v1/github/connection", json={"token": "ghp_wrongtoken_00000000000"})
    # 400, not 401: a rejected GitHub token is bad input, not an expired NexusAI session.
    assert r.status_code == 400 and r.json()["error"]["code"] == "github_auth_failed"
    assert client.get("/api/v1/auth/session").status_code == 200


def test_github_flow_and_token_encrypted_at_rest(client, fake_llm):
    created: list = []
    gh_service.set_transport(github_transport(created))
    st = client.put("/api/v1/github/connection", json={"token": TOKEN}).json()
    assert st["connected"] and st["github_login"] == "octo" and TOKEN not in st["token_hint"]
    with session_factory()() as db:
        row = db.query(GithubConnection).one()
        assert TOKEN not in row.encrypted_token
    repos = client.get("/api/v1/github/available-repositories").json()
    assert repos[0]["full_name"] == "acme/checkout" and repos[0]["tracked"] is False
    repo = client.post("/api/v1/github/repositories", json={"full_name": "acme/checkout"}).json()
    rid = repo["id"]
    assert client.post("/api/v1/github/repositories", json={"full_name": "acme/checkout"}).status_code == 409
    tree = client.get(f"/api/v1/github/repositories/{rid}/tree").json()
    assert tree[0]["type"] == "file" or tree[0]["type"] == "dir"
    f = client.get(f"/api/v1/github/repositories/{rid}/file", params={"path": "README.md"}).json()
    assert "make dev" in f["content"]
    assert client.get(f"/api/v1/github/repositories/{rid}/commits").json()[0]["author"] == "Bob"
    c = client.get(f"/api/v1/github/repositories/{rid}/commits/deadbeef").json()
    assert c["files"][0]["filename"] == "settings.py"
    issues = client.get(f"/api/v1/github/repositories/{rid}/issues").json()
    assert [i["number"] for i in issues] == [7]  # pull requests filtered out
    assert client.get(f"/api/v1/github/repositories/{rid}/search", params={"q": "pool"}).json()["total_count"] == 1
    analyzed = client.post(f"/api/v1/github/repositories/{rid}/analyze").json()
    assert analyzed["analysis"]["summary"] == "A demo service."
    docs = client.post(f"/api/v1/github/repositories/{rid}/sync-docs").json()
    assert docs and docs[0]["source_type"] == "github"
    assert client.get(f"/api/v1/documents/{docs[0]['id']}").json()["status"] == "ready"
    # issue creation needs explicit confirmation
    pending = client.post(f"/api/v1/github/repositories/{rid}/issues", json={"title": "Bug found", "body": "x"})
    assert pending.status_code == 400 and pending.json()["error"]["code"] == "confirmation_required"
    assert created == []
    done = client.post(f"/api/v1/github/repositories/{rid}/issues",
                       json={"title": "Bug found", "body": "x", "confirm": True})
    assert done.status_code == 201 and done.json()["number"] == 42 and len(created) == 1
    # name-addressed routes used by MCP only work for tracked repos
    assert client.get("/api/v1/github/by-name/issues", params={"repo": "acme/checkout"}).status_code == 200
    r = client.get("/api/v1/github/by-name/issues", params={"repo": "other/repo"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "repository_not_tracked"


def test_member_cannot_connect_github():
    owner = make_client()
    register(owner, "own@example.com", "Team")
    member = make_client()
    register(member, "mem@example.com", "Personal")
    tid = owner.get("/api/v1/organizations/current").json()["id"]
    owner.post("/api/v1/organizations/current/members", json={"email": "mem@example.com", "role": "member"})
    member.post("/api/v1/organizations/switch", json={"organization_id": tid})
    gh_service.set_transport(github_transport())
    assert member.put("/api/v1/github/connection", json={"token": TOKEN}).status_code == 403


def test_evaluation_run_compares_configurations(client, fake_llm):
    upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)
    body = {"name": "smoke", "top_k": 3, "evaluate_generation": True, "items": [
        {"question": "What does PAY_TIMEOUT_504 mean?", "expected_documents": ["Payments API"]},
        {"question": "How do I fix connection pool exhausted?", "expected_documents": ["runbook.md"],
         "expected_phrases": ["DB_POOL_SIZE"]},
    ]}
    run = client.post("/api/v1/evaluations/runs", json=body).json()
    detail = client.get(f"/api/v1/evaluations/runs/{run['id']}").json()
    assert detail["status"] == "completed", detail
    configs = detail["summary"]["configurations"]
    assert set(configs) == {"dense", "sparse", "hybrid", "hybrid_rerank"}
    for m in configs.values():
        assert 0 <= m["precision_at_k"] <= 1 and 0 <= m["recall_at_k"] <= 1 and 0 <= m["mrr"] <= 1
    assert configs["sparse"]["hit_rate"] == 1.0  # exact identifiers are BM25's strength
    gen = detail["summary"]["generation"]
    assert gen["faithfulness"] == 1.0 and 0 <= gen["citation_correctness"] <= 1
    latest = client.get("/api/v1/evaluations/metrics").json()["latest_evaluation"]
    assert latest["id"] == run["id"]


def test_evaluation_waits_out_rate_limits_and_reports_how_many_were_scored(client, fake_llm, monkeypatch):
    from app.llm.client import LLMError
    from app.services import evaluation

    waits: list[float] = []
    monkeypatch.setattr(evaluation.time, "sleep", waits.append)
    real_complete = fake_llm.complete
    state = {"calls": 0}

    def flaky(system, turns, **kwargs):
        state["calls"] += 1
        if state["calls"] == 1:  # first call of the run hits the per-minute quota once
            err = LLMError("quota")
            err.provider_status, err.retry_after = 429, 37.0
            raise err
        return real_complete(system, turns, **kwargs)

    monkeypatch.setattr(fake_llm, "complete", flaky)
    upload(client, "payments.md", PAYMENTS_MD)
    body = {"name": "rl", "top_k": 3, "evaluate_generation": True, "items": [
        {"question": "What does PAY_TIMEOUT_504 mean?", "expected_documents": ["Payments API"]},
        {"question": "How are payments retried?", "expected_documents": ["Payments API"]}]}
    run = client.post("/api/v1/evaluations/runs", json=body).json()
    gen = client.get(f"/api/v1/evaluations/runs/{run['id']}").json()["summary"]["generation"]
    assert waits == [37.0]
    assert gen["scored"] == 2 and gen["attempted"] == 2


def test_evaluation_marks_partial_generation_scores(client, fake_llm, monkeypatch):
    from app.llm.client import LLMError
    from app.services import evaluation

    monkeypatch.setattr(evaluation.time, "sleep", lambda s: None)
    real_complete = fake_llm.complete

    def broken_for_retries(system, turns, **kwargs):
        if "What does PAY_TIMEOUT_504 mean?" in turns[-1].content:
            err = LLMError("daily quota exhausted")
            err.provider_status = 429
            raise err
        return real_complete(system, turns, **kwargs)

    monkeypatch.setattr(fake_llm, "complete", broken_for_retries)
    upload(client, "payments.md", PAYMENTS_MD)
    body = {"name": "partial", "top_k": 3, "evaluate_generation": True, "items": [
        {"question": "What does PAY_TIMEOUT_504 mean?", "expected_documents": ["Payments API"]},
        {"question": "How are payments retried?", "expected_documents": ["Payments API"]}]}
    run = client.post("/api/v1/evaluations/runs", json=body).json()
    detail = client.get(f"/api/v1/evaluations/runs/{run['id']}").json()
    gen = detail["summary"]["generation"]
    assert gen["scored"] == 1 and gen["attempted"] == 2
    assert "error" in detail["results"][0]["generation"]
