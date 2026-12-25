from app.incidents.log_parser import analyze_logs
from app.services import github as gh_service
from tests.conftest import RUNBOOK_MD, github_transport, upload

LOGS = """2026-12-20T10:00:01Z INFO checkout started
2026-12-20T10:00:05Z ERROR sqlalchemy.exc.TimeoutError: QueuePool limit of size 10 overflow 0 reached, pool timeout 30
2026-12-20T10:00:06Z ERROR sqlalchemy.exc.TimeoutError: QueuePool limit of size 10 overflow 0 reached, pool timeout 30
2026-12-20T10:00:07Z WARN retrying request id=8f2c
Traceback (most recent call last):
  File "/app/checkout/db.py", line 42, in get_session
  File "/app/checkout/handlers.py", line 88, in pay
2026-12-20T10:00:09Z ERROR request failed status=503 upstream=payments
"""


def test_log_parser_extracts_verifiable_facts():
    a = analyze_logs(LOGS)
    assert a.error_lines >= 3 and a.warning_lines == 1
    assert "TimeoutError" in " ".join(a.exception_types)
    assert a.http_statuses.get("503") == 1
    assert a.stack_frames[0].startswith("/app/checkout/handlers.py:88")
    assert a.top_errors[0].count == 2  # identical errors after normalising numbers/timestamps
    assert a.category == "database"
    assert a.first_timestamp == "2026-12-20T10:00:01Z"
    assert any("503" in f for f in a.facts())


def _incident(client, **extra):
    body = {"title": "Checkout returns 503", "description": "Spike in failed payments after deploy",
            "severity": "sev2", "service": "checkout", "environment": "production", "logs": LOGS, **extra}
    resp = client.post("/api/v1/incidents", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_incident_crud_search_and_similarity(client):
    inc = _incident(client)
    assert inc["category"] == "database" and inc["log_analysis"]["error_lines"] >= 3
    other = _incident(client, title="Checkout pool timeouts again", logs=LOGS)
    client.patch(f"/api/v1/incidents/{inc['id']}", json={"status": "resolved",
                                                         "resolution": "Raised DB_POOL_SIZE to 30"})
    assert client.get(f"/api/v1/incidents/{inc['id']}").json()["resolved_at"] is not None
    similar = client.get(f"/api/v1/incidents/{other['id']}/similar").json()
    assert similar and similar[0]["id"] == inc["id"] and similar[0]["resolution"].startswith("Raised")
    assert client.get("/api/v1/incidents", params={"status": "resolved"}).json()["total"] == 1
    assert client.get("/api/v1/incidents", params={"q": "again"}).json()["total"] == 1
    logs = client.get(f"/api/v1/incidents/{inc['id']}/logs").json()
    assert "QueuePool" in logs["logs"]
    assert client.delete(f"/api/v1/incidents/{other['id']}").status_code == 204


def test_investigation_without_llm_produces_evidence_only_report(client):
    upload(client, "runbook.md", RUNBOOK_MD)
    inc = _incident(client)
    run = client.post(f"/api/v1/incidents/{inc['id']}/investigate").json()
    detail = client.get(f"/api/v1/agents/runs/{run['id']}").json()
    assert detail["status"] == "completed", detail
    report = client.get(f"/api/v1/incidents/{inc['id']}").json()["report"]
    assert report["mode"] == "evidence_only" and report["hypotheses"] == []
    assert all(f["evidence"][0].startswith("L") for f in report["verified_facts"])
    assert report["evidence"]["knowledge"]  # runbook retrieved via fallback queries
    assert any("LLM not configured" in e for e in report["errors"])


def test_investigation_demotes_unsupported_facts_and_skips_approval_without_github(client, fake_llm):
    upload(client, "runbook.md", RUNBOOK_MD)
    inc = _incident(client)
    run = client.post(f"/api/v1/incidents/{inc['id']}/investigate").json()
    detail = client.get(f"/api/v1/agents/runs/{run['id']}").json()
    assert detail["status"] == "completed"
    nodes = [s["node"] for s in detail["steps"]]
    assert nodes == ["parse_logs", "plan", "search_knowledge", "search_incidents", "evaluate", "finalize"]
    report = client.get(f"/api/v1/incidents/{inc['id']}").json()["report"]
    facts = [f["statement"] for f in report["verified_facts"]]
    assert facts == ["The log shows repeated pool timeout errors."]
    demoted = [h for h in report["hypotheses"] if h["confidence"] == "low" and not h["evidence"]]
    assert {h["statement"] for h in demoted} == {"The deploy changed the pool size.", "Invented fact."}
    assert report["demoted_facts"] == 2
    assert report["recommended_actions"][0]["evidence"] == ["K1"]
    assert report["actions"] == []  # no GitHub connected, so no issue proposal
    tools = {t["tool_name"] for t in detail["tool_executions"]}
    assert {"search_knowledge_base", "search_incidents"} <= tools
    assert client.get(f"/api/v1/incidents/{inc['id']}").json()["status"] == "investigating"
    # concurrent runs for the same incident are rejected while one is active? (completed now, so allowed)
    assert client.post(f"/api/v1/incidents/{inc['id']}/investigate").status_code == 202


def _connect_github(client, created):
    gh_service.set_transport(github_transport(created))
    assert client.put("/api/v1/github/connection",
                      json={"token": "ghp_testtoken_1234567890abcdef"}).status_code == 200
    return client.post("/api/v1/github/repositories", json={"full_name": "acme/checkout"}).json()


def test_investigation_with_github_requires_human_approval(client, fake_llm):
    created: list = []
    repo = _connect_github(client, created)
    upload(client, "runbook.md", RUNBOOK_MD)
    inc = _incident(client, repository_id=repo["id"])
    run = client.post(f"/api/v1/incidents/{inc['id']}/investigate").json()
    detail = client.get(f"/api/v1/agents/runs/{run['id']}").json()
    assert detail["status"] == "awaiting_approval", detail
    assert "github_context" in [s["node"] for s in detail["steps"]]
    assert detail["proposed_actions"][0]["type"] == "create_github_issue"
    assert created == []  # nothing external happened yet
    client.post(f"/api/v1/agents/runs/{run['id']}/approval", json={"approved_action_ids": ["A1"]})
    final = client.get(f"/api/v1/agents/runs/{run['id']}").json()
    assert final["status"] == "completed", final
    assert final["proposed_actions"][0]["status"] == "executed"
    assert created and created[0]["title"] == "Increase DB pool size"
    report = client.get(f"/api/v1/incidents/{inc['id']}").json()["report"]
    assert report["evidence"]["github"][0]["message"].startswith("Reduce DB pool")
    assert report["actions"][0]["result"]["number"] == 42


def test_rejected_actions_are_not_executed(client, fake_llm):
    created: list = []
    repo = _connect_github(client, created)
    inc = _incident(client, repository_id=repo["id"])
    run = client.post(f"/api/v1/incidents/{inc['id']}/investigate").json()
    assert client.post(f"/api/v1/incidents/{inc['id']}/investigate").status_code == 409  # one active run
    client.post(f"/api/v1/agents/runs/{run['id']}/approval", json={"approved_action_ids": []})
    final = client.get(f"/api/v1/agents/runs/{run['id']}").json()
    assert final["status"] == "completed" and final["proposed_actions"][0]["status"] == "rejected"
    assert created == []
