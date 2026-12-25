"""Tenant isolation and role-based access control."""

import uuid

from tests.conftest import PASSWORD, PAYMENTS_MD, make_client, register, upload


def _two_orgs():
    a = make_client()
    register(a, "a@example.com", "Org A")
    b = make_client()
    register(b, "b@example.com", "Org B")
    return a, b


def test_documents_are_invisible_across_organizations():
    a, b = _two_orgs()
    doc = upload(a, "payments.md", PAYMENTS_MD)
    assert b.get("/api/v1/documents").json()["total"] == 0
    assert b.get(f"/api/v1/documents/{doc['id']}").status_code == 404
    assert b.get(f"/api/v1/documents/{doc['id']}/chunks").status_code == 404
    assert b.delete(f"/api/v1/documents/{doc['id']}").status_code == 404
    # Retrieval (dense + BM25) must never surface another tenant's chunks.
    for mode in ("dense", "sparse", "hybrid"):
        hits = b.post("/api/v1/search", json={"query": "max_retry_attempts exponential backoff",
                                              "mode": mode}).json()["hits"]
        assert hits == [], mode
    assert a.post("/api/v1/search", json={"query": "max_retry_attempts"}).json()["hits"]


def test_org_id_in_request_body_is_ignored():
    a, b = _two_orgs()
    org_a = a.get("/api/v1/organizations/current").json()["id"]
    upload(a, "payments.md", PAYMENTS_MD)
    # An attacker-supplied organization id is not a recognised field; the session decides the tenant.
    resp = b.post("/api/v1/search", json={"query": "retry", "organization_id": org_a})
    assert resp.status_code == 200 and resp.json()["hits"] == []


def test_cannot_switch_into_foreign_organization():
    a, b = _two_orgs()
    org_a = a.get("/api/v1/organizations/current").json()["id"]
    resp = b.post("/api/v1/organizations/switch", json={"organization_id": org_a})
    assert resp.status_code == 403


def test_viewer_cannot_write_and_admin_cannot_remove_last_owner():
    owner = make_client()
    register(owner, "owner@example.com", "Team")
    viewer = make_client()
    register(viewer, "viewer@example.com", "Viewer Personal")
    team_id = owner.get("/api/v1/organizations/current").json()["id"]
    assert owner.post("/api/v1/organizations/current/members",
                      json={"email": "viewer@example.com", "role": "viewer"}).status_code == 201
    assert viewer.post("/api/v1/organizations/switch", json={"organization_id": team_id}).status_code == 200
    resp = viewer.post("/api/v1/documents", files={"file": ("a.md", b"# A\n\nhello world text", "text/markdown")})
    assert resp.status_code == 403
    assert viewer.get("/api/v1/documents").status_code == 200  # read is allowed
    owner_id = owner.get("/api/v1/users/me").json()["id"]
    resp = owner.patch(f"/api/v1/organizations/current/members/{owner_id}", json={"role": "admin"})
    assert resp.status_code == 409


def test_removed_member_loses_access_immediately():
    owner = make_client()
    register(owner, "o2@example.com", "Team2")
    member = make_client()
    register(member, "m2@example.com", "Personal")
    team_id = owner.get("/api/v1/organizations/current").json()["id"]
    owner.post("/api/v1/organizations/current/members", json={"email": "m2@example.com", "role": "member"})
    member.post("/api/v1/organizations/switch", json={"organization_id": team_id})
    member_id = member.get("/api/v1/users/me").json()["id"]
    assert member.get("/api/v1/documents").status_code == 200
    assert owner.delete(f"/api/v1/organizations/current/members/{member_id}").status_code == 204
    assert member.get("/api/v1/documents").status_code == 403


def test_api_token_is_bound_to_its_org_and_scopes():
    a, b = _two_orgs()
    upload(a, "payments.md", PAYMENTS_MD)
    created = a.post("/api/v1/tokens", json={"name": "mcp", "scopes": ["read"]}).json()
    token = created["token"]
    assert token.startswith("nxs_")
    assert "token" not in a.get("/api/v1/tokens").json()[0]  # plaintext is shown once only
    bot = make_client()
    headers = {"Authorization": f"Bearer {token}"}
    assert bot.post("/api/v1/search", json={"query": "retry backoff"}, headers=headers).json()["hits"]
    # read-only token cannot write
    resp = bot.post("/api/v1/incidents", json={"title": "x happened"}, headers=headers)
    assert resp.status_code == 403
    # MCP calls through tokens are logged as tool executions
    tools = a.get("/api/v1/agents/tool-executions").json()["items"]
    assert tools and tools[0]["tool_name"] == "search_knowledge_base" and tools[0]["source"] == "mcp"
    # revocation takes effect immediately
    a.delete(f"/api/v1/tokens/{created['id']}")
    assert bot.post("/api/v1/search", json={"query": "retry"}, headers=headers).status_code == 401
    assert bot.get("/api/v1/documents", headers={"Authorization": "Bearer nxs_invalid"}).status_code == 401


def test_audit_log_records_security_events():
    c = make_client()
    register(c, "aud@example.com")
    upload(c, "payments.md", PAYMENTS_MD)
    actions = [e["action"] for e in c.get("/api/v1/organizations/current/audit-logs").json()["items"]]
    assert "user.register" in actions and "document.upload" in actions


def test_unknown_ids_return_404_not_500():
    c = make_client()
    register(c, "x@example.com")
    assert c.get(f"/api/v1/documents/{uuid.uuid4()}").status_code == 404
    assert c.get(f"/api/v1/incidents/{uuid.uuid4()}").status_code == 404
    assert c.get(f"/api/v1/conversations/{uuid.uuid4()}").status_code == 404
    _ = PASSWORD
