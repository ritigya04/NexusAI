"""Each MCP tool is tested against a mocked NexusAI backend: schema, request mapping and error handling."""

import asyncio
import json

import httpx
import pytest
from mcp.server.mcpserver.exceptions import ToolError

from nexus_mcp.backend import Backend
from nexus_mcp.config import Settings
from nexus_mcp.server import build_server

TOKEN = "nxs_test_token"


class FakeBackend:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        assert request.headers["authorization"] == f"Bearer {TOKEN}"
        p, q = request.url.path, dict(request.url.params)
        if p == "/api/v1/search":
            return httpx.Response(200, json={"query": "retry", "hits": [
                {"title": "Payments API", "page": None, "section": "Retries", "text": "Use backoff",
                 "score": 0.03, "rerank_score": 4.2, "document_id": "d1"}]})
        if p == "/api/v1/incidents/similar":
            return httpx.Response(200, json=[{"id": "i1", "title": "Pool exhausted", "score": 0.9}])
        if p == "/api/v1/incidents/i1/logs":
            return httpx.Response(200, json={"incident_id": "i1", "logs": "ERROR boom", "truncated": False})
        if p == "/api/v1/incidents/missing/logs":
            return httpx.Response(404, json={"error": {"code": "not_found", "message": "Incident not found"}})
        if p == "/api/v1/github/by-name/search":
            return httpx.Response(200, json={"total_count": 1, "items": [{"path": "src/app.py"}], "q": q})
        if p == "/api/v1/github/by-name/file":
            return httpx.Response(200, json={"path": q["path"], "content": "print(1)", "ref": q.get("ref")})
        if p == "/api/v1/github/by-name/commit":
            return httpx.Response(200, json={"sha": q["sha"], "message": "fix"})
        if p == "/api/v1/github/by-name/issues" and request.method == "GET":
            return httpx.Response(200, json=[{"number": 7, "title": "Bug", "state": q["state"]}])
        if p == "/api/v1/github/by-name/issues" and request.method == "POST":
            body = json.loads(request.content)
            if not body["confirm"]:
                return httpx.Response(400, json={"error": {"code": "confirmation_required", "message": "confirm"}})
            if q["repo"] == "acme/readonly":
                return httpx.Response(403, json={"error": {"code": "forbidden", "message": "no write scope"}})
            return httpx.Response(201, json={"number": 42, "html_url": "https://github.com/acme/x/issues/42",
                                             "title": body["title"]})
        if p == "/api/v1/documents":
            return httpx.Response(200, json={"items": [{"id": "d1", "title": "Payments API", "content_type": "md",
                                                        "status": "ready", "chunk_count": 3}], "total": 1})
        if p == "/api/v1/incidents":
            return httpx.Response(200, json={"items": [{"id": "i1", "title": "Pool", "severity": "sev2",
                                                        "status": "open", "service": "checkout",
                                                        "category": "database", "created_at": "2026-12-20"}]})
        return httpx.Response(404, json={"error": {"code": "not_found", "message": "nope"}})


@pytest.fixture
def setup():
    fake = FakeBackend()
    backend = Backend(Settings(nexus_api_url="http://backend", nexus_api_token=TOKEN),
                      transport=httpx.MockTransport(fake))
    return build_server(backend), fake


def call(server, name, args):
    result = asyncio.run(server.call_tool(name, args))
    assert result.is_error is False
    structured = result.structured_content
    if structured is not None and set(structured) == {"result"}:  # list results are wrapped by the SDK
        return structured["result"]
    return json.loads(result.content[0].text)


def test_all_eight_tools_are_listed_with_schemas(setup):
    server, _ = setup
    tools = {t.name: t for t in asyncio.run(server.list_tools())}
    assert set(tools) == {"search_knowledge_base", "search_github_code", "get_file_content", "get_commit_details",
                          "list_github_issues", "search_incidents", "get_deployment_logs", "create_github_issue"}
    for t in tools.values():
        assert t.description and t.input_schema["type"] == "object"
        assert "organization_id" not in json.dumps(t.input_schema)  # tenant never chosen by the model
    assert tools["search_knowledge_base"].annotations.read_only_hint is True
    assert tools["create_github_issue"].annotations.read_only_hint is False
    assert tools["get_file_content"].input_schema["properties"]["repo"]["pattern"]


def test_search_knowledge_base(setup):
    server, fake = setup
    out = call(server, "search_knowledge_base", {"query": "retry", "top_k": 3})
    assert out["results"][0]["score"] == 4.2 and out["results"][0]["section"] == "Retries"
    assert json.loads(fake.requests[0].content) == {"query": "retry", "top_k": 3}


def test_incident_tools(setup):
    server, _ = setup
    assert call(server, "search_incidents", {"query": "pool exhausted"})[0]["id"] == "i1"
    assert call(server, "get_deployment_logs", {"incident_id": "i1"})["logs"] == "ERROR boom"


def test_github_read_tools(setup):
    server, fake = setup
    assert call(server, "search_github_code", {"repo": "acme/checkout", "query": "pool"})["total_count"] == 1
    f = call(server, "get_file_content", {"repo": "acme/checkout", "path": "src/app.py", "ref": "main"})
    assert f["content"] == "print(1)" and f["ref"] == "main"
    assert call(server, "get_commit_details", {"repo": "acme/checkout", "sha": "abc123"})["sha"] == "abc123"
    assert call(server, "list_github_issues", {"repo": "acme/checkout", "state": "all"})[0]["state"] == "all"


def test_create_issue_requires_confirmation(setup):
    server, fake = setup
    preview = call(server, "create_github_issue", {"repo": "acme/checkout", "title": "Pool too small"})
    assert preview["status"] == "confirmation_required" and not fake.requests  # nothing sent to backend
    created = call(server, "create_github_issue", {"repo": "acme/checkout", "title": "Pool too small",
                                                   "body": "details", "confirm": True})
    assert created["status"] == "created" and created["number"] == 42


def test_errors_are_reported_as_tool_errors(setup):
    server, _ = setup
    with pytest.raises(ToolError, match="Incident not found"):
        asyncio.run(server.call_tool("get_deployment_logs", {"incident_id": "missing"}))
    with pytest.raises(ToolError, match="write"):
        asyncio.run(server.call_tool("create_github_issue", {"repo": "acme/readonly", "title": "abc",
                                                             "confirm": True}))


def test_input_validation(setup):
    server, _ = setup
    with pytest.raises(ToolError):
        asyncio.run(server.call_tool("get_file_content", {"repo": "not a repo", "path": "x"}))
    with pytest.raises(ToolError):
        asyncio.run(server.call_tool("search_knowledge_base", {"query": "x", "top_k": 99}))


def test_resources_and_prompts(setup):
    server, _ = setup
    uris = {str(r.uri) for r in asyncio.run(server.list_resources())}
    assert uris == {"nexus://documents", "nexus://incidents/recent"}
    contents = asyncio.run(server.read_resource("nexus://documents"))
    first = list(contents)[0]
    assert "Payments API" in (getattr(first, "content", None) or getattr(first, "text", ""))
    prompts = {p.name for p in asyncio.run(server.list_prompts())}
    assert prompts == {"investigate_incident", "answer_from_docs"}
    msg = asyncio.run(server.get_prompt("investigate_incident", {"incident_id": "i1"}))
    assert "Verified facts" in json.dumps(msg.model_dump(mode="json"))


def test_missing_token_fails_fast():
    with pytest.raises(RuntimeError, match="NEXUS_API_TOKEN"):
        Backend(Settings(nexus_api_token=""))
