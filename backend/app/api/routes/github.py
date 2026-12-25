"""GitHub Intelligence API. Every call uses the organization's own encrypted GitHub credential."""

import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Query, Request, Response, status
from sqlalchemy import select

from app.api.deps import DB, AdminCtx, Ctx, MemberCtx, client_ip
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import rate_limiter
from app.ingestion.pipeline import process_document
from app.models import Repository
from app.schemas.knowledge import DocumentOut
from app.schemas.operations import (
    CreateIssueRequest,
    GithubConnectRequest,
    GithubStatus,
    RepositoryOut,
    RepoSummary,
    TrackRepoRequest,
)
from app.services import audit
from app.services import github as gh_service
from app.services.tooling import tool_execution

router = APIRouter(prefix="/github", tags=["github"])


class ConfirmationRequiredError(AppError):
    status_code = 400
    code = "confirmation_required"


@router.get("/status", response_model=GithubStatus)
def github_status(ctx: Ctx, db: DB) -> GithubStatus:
    conn = gh_service.get_connection(db, ctx.org_id)
    if conn is None:
        return GithubStatus(connected=False)
    return GithubStatus(connected=True, github_login=conn.github_login, token_hint=conn.token_hint,
                        scopes=conn.scopes, connected_at=conn.updated_at)


@router.put("/connection", response_model=GithubStatus)
def connect(body: GithubConnectRequest, request: Request, ctx: AdminCtx, db: DB) -> GithubStatus:
    rate_limiter.check(f"github:{ctx.user_id}", get_settings().rate_limit_github_per_min)
    conn = gh_service.connect(db, ctx.org_id, ctx.user_id, body.token.strip())
    audit.record(db, "github.connect", org_id=ctx.org_id, user_id=ctx.user_id, target_type="github",
                 details={"login": conn.github_login}, ip=client_ip(request))
    return GithubStatus(connected=True, github_login=conn.github_login, token_hint=conn.token_hint,
                        scopes=conn.scopes, connected_at=conn.updated_at)


@router.delete("/connection", status_code=status.HTTP_204_NO_CONTENT)
def disconnect(request: Request, ctx: AdminCtx, db: DB) -> Response:
    conn = gh_service.get_connection(db, ctx.org_id)
    if conn:
        db.delete(conn)
        db.commit()
        audit.record(db, "github.disconnect", org_id=ctx.org_id, user_id=ctx.user_id, target_type="github",
                     ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/available-repositories", response_model=list[RepoSummary])
def available_repositories(ctx: Ctx, db: DB, page: int = Query(1, ge=1, le=20)) -> list[RepoSummary]:
    """Repositories the connected token can see (not yet necessarily tracked)."""
    tracked = set(db.scalars(select(Repository.full_name).where(Repository.organization_id == ctx.org_id)))
    with gh_service.client_for(db, ctx.org_id) as gh:
        repos = gh.list_repos(page)
    return [RepoSummary(full_name=r["full_name"], description=r.get("description"), private=r.get("private", False),
                        language=r.get("language"), updated_at=r.get("updated_at"), html_url=r.get("html_url"),
                        tracked=r["full_name"] in tracked) for r in repos]


@router.get("/repositories", response_model=list[RepositoryOut])
def list_tracked(ctx: Ctx, db: DB) -> list[RepositoryOut]:
    rows = db.scalars(select(Repository).where(Repository.organization_id == ctx.org_id)
                      .order_by(Repository.full_name)).all()
    return [RepositoryOut.model_validate(r) for r in rows]


@router.post("/repositories", response_model=RepositoryOut, status_code=status.HTTP_201_CREATED)
def track(body: TrackRepoRequest, request: Request, ctx: MemberCtx, db: DB) -> RepositoryOut:
    rate_limiter.check(f"github:{ctx.user_id}", get_settings().rate_limit_github_per_min)
    repo = gh_service.track_repository(db, ctx.org_id, body.full_name)
    audit.record(db, "github.repo_track", org_id=ctx.org_id, user_id=ctx.user_id, target_type="repository",
                 target_id=repo.id, details={"repo": repo.full_name}, ip=client_ip(request))
    return RepositoryOut.model_validate(repo)


@router.get("/repositories/{repo_id}", response_model=RepositoryOut)
def get_repo(repo_id: uuid.UUID, ctx: Ctx, db: DB) -> RepositoryOut:
    return RepositoryOut.model_validate(gh_service.get_repository(db, ctx.org_id, repo_id))


@router.delete("/repositories/{repo_id}", status_code=status.HTTP_204_NO_CONTENT)
def untrack(repo_id: uuid.UUID, request: Request, ctx: MemberCtx, db: DB) -> Response:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    db.delete(repo)
    db.commit()
    audit.record(db, "github.repo_untrack", org_id=ctx.org_id, user_id=ctx.user_id, target_type="repository",
                 target_id=repo_id, ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/repositories/{repo_id}/tree")
def tree(repo_id: uuid.UUID, ctx: Ctx, db: DB, path: str = Query("", max_length=500),
         ref: str | None = Query(None, max_length=200)) -> list[dict]:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    with gh_service.client_for(db, ctx.org_id) as gh:
        entries = gh.tree(repo.full_name, path, ref or repo.default_branch)
    return [{"name": e.get("name"), "path": e.get("path"), "type": e.get("type"), "size": e.get("size")}
            for e in entries]


def _file(db, ctx, full_name: str, path: str, ref: str | None) -> dict:
    with tool_execution(ctx, "get_file_content", {"repo": full_name, "path": path}) as rec:
        with gh_service.client_for(db, ctx.org_id) as gh:
            data = gh.file(full_name, path, ref)
        rec.summary = f"{data['size']} bytes"
    return data


@router.get("/repositories/{repo_id}/file")
def file(repo_id: uuid.UUID, ctx: Ctx, db: DB, path: str = Query(..., min_length=1, max_length=500),
         ref: str | None = Query(None, max_length=200)) -> dict:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    return _file(db, ctx, repo.full_name, path, ref or repo.default_branch)


@router.get("/repositories/{repo_id}/commits")
def commits(repo_id: uuid.UUID, ctx: Ctx, db: DB, path: str | None = Query(None, max_length=500)) -> list[dict]:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    with gh_service.client_for(db, ctx.org_id) as gh:
        items = gh.commits(repo.full_name, path)
    return [{"sha": c["sha"], "message": c["commit"]["message"],
             "author": (c["commit"].get("author") or {}).get("name"),
             "date": (c["commit"].get("author") or {}).get("date"), "html_url": c.get("html_url")} for c in items]


def _commit(db, ctx, full_name: str, sha: str) -> dict:
    with tool_execution(ctx, "get_commit_details", {"repo": full_name, "sha": sha}) as rec:
        with gh_service.client_for(db, ctx.org_id) as gh:
            c = gh.commit(full_name, sha)
        rec.summary = f"{len(c.get('files', []))} files"
    return {"sha": c["sha"], "message": c["commit"]["message"],
            "author": (c["commit"].get("author") or {}).get("name"),
            "date": (c["commit"].get("author") or {}).get("date"), "html_url": c.get("html_url"),
            "stats": c.get("stats", {}),
            "files": [{"filename": f["filename"], "status": f["status"], "additions": f["additions"],
                       "deletions": f["deletions"], "patch": (f.get("patch") or "")[:4000]}
                      for f in c.get("files", [])[:50]]}


@router.get("/repositories/{repo_id}/commits/{sha}")
def commit(repo_id: uuid.UUID, sha: str, ctx: Ctx, db: DB) -> dict:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    return _commit(db, ctx, repo.full_name, sha)


def _issues(db, ctx, full_name: str, state: str) -> list[dict]:
    with tool_execution(ctx, "list_github_issues", {"repo": full_name, "state": state}) as rec:
        with gh_service.client_for(db, ctx.org_id) as gh:
            items = gh.issues(full_name, state)
        rec.summary = f"{len(items)} issues"
    return [{"number": i["number"], "title": i["title"], "state": i["state"],
             "author": (i.get("user") or {}).get("login"), "labels": [lb["name"] for lb in i.get("labels", [])],
             "comments": i.get("comments", 0), "created_at": i.get("created_at"), "html_url": i.get("html_url"),
             "body": (i.get("body") or "")[:2000]} for i in items]


@router.get("/repositories/{repo_id}/issues")
def issues(repo_id: uuid.UUID, ctx: Ctx, db: DB,
           state: Literal["open", "closed", "all"] = "open") -> list[dict]:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    return _issues(db, ctx, repo.full_name, state)


def _search(db, ctx, full_name: str, q: str) -> dict:
    with tool_execution(ctx, "search_github_code", {"repo": full_name, "q": q}) as rec:
        with gh_service.client_for(db, ctx.org_id) as gh:
            data = gh.search_code(full_name, q)
        rec.summary = f"{data.get('total_count', 0)} matches"
    return {"total_count": data.get("total_count", 0),
            "items": [{"name": i["name"], "path": i["path"], "html_url": i.get("html_url")}
                      for i in data.get("items", [])]}


@router.get("/repositories/{repo_id}/search")
def search_code(repo_id: uuid.UUID, ctx: Ctx, db: DB, q: str = Query(..., min_length=2, max_length=200)) -> dict:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    return _search(db, ctx, repo.full_name, q)


@router.post("/repositories/{repo_id}/analyze", response_model=RepositoryOut)
def analyze(repo_id: uuid.UUID, ctx: MemberCtx, db: DB) -> RepositoryOut:
    rate_limiter.check(f"github:{ctx.user_id}", get_settings().rate_limit_github_per_min)
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    return RepositoryOut.model_validate(gh_service.analyze_repository(db, ctx.org_id, ctx.user_id, repo))


@router.post("/repositories/{repo_id}/sync-docs", response_model=list[DocumentOut],
             status_code=status.HTTP_202_ACCEPTED)
def sync_docs(repo_id: uuid.UUID, request: Request, ctx: MemberCtx, db: DB,
              background: BackgroundTasks) -> list[DocumentOut]:
    rate_limiter.check(f"github:{ctx.user_id}", get_settings().rate_limit_github_per_min)
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    docs = gh_service.sync_documentation(db, ctx.org_id, ctx.user_id, repo)
    for d in docs:
        background.add_task(process_document, d.id)
    audit.record(db, "github.sync_docs", org_id=ctx.org_id, user_id=ctx.user_id, target_type="repository",
                 target_id=repo.id, details={"documents": len(docs)}, ip=client_ip(request))
    return [DocumentOut.model_validate(d) for d in docs]


def _create_issue(db, ctx, full_name: str, body: CreateIssueRequest, ip: str | None) -> dict:
    if not body.confirm:
        raise ConfirmationRequiredError("Set confirm=true to create the issue. This is visible on GitHub.",
                                        details={"preview": {"repo": full_name, "title": body.title,
                                                             "body": body.body, "labels": body.labels}})
    with tool_execution(ctx, "create_github_issue", {"repo": full_name, "title": body.title}) as rec:
        with gh_service.client_for(db, ctx.org_id) as gh:
            issue = gh.create_issue(full_name, body.title, body.body, body.labels)
        rec.summary = f"#{issue['number']}"
    audit.record(db, "github.issue_create", org_id=ctx.org_id, user_id=ctx.user_id, target_type="github_issue",
                 target_id=str(issue["number"]), details={"repo": full_name, "via": ctx.via}, ip=ip)
    return {"number": issue["number"], "html_url": issue["html_url"], "title": issue["title"]}


@router.post("/repositories/{repo_id}/issues", status_code=status.HTTP_201_CREATED)
def create_issue(repo_id: uuid.UUID, body: CreateIssueRequest, request: Request, ctx: MemberCtx, db: DB) -> dict:
    repo = gh_service.get_repository(db, ctx.org_id, repo_id)
    return _create_issue(db, ctx, repo.full_name, body, client_ip(request))


# --- Name-addressed routes used by the MCP server (repo given as "owner/name", must be tracked) ---
@router.get("/by-name/file")
def file_by_name(ctx: Ctx, db: DB, repo: str = Query(..., max_length=200), path: str = Query(..., max_length=500),
                 ref: str | None = Query(None, max_length=200)) -> dict:
    r = gh_service.repository_by_name(db, ctx.org_id, repo)
    return _file(db, ctx, r.full_name, path, ref or r.default_branch)


@router.get("/by-name/commit")
def commit_by_name(ctx: Ctx, db: DB, repo: str = Query(..., max_length=200),
                   sha: str = Query(..., max_length=64)) -> dict:
    r = gh_service.repository_by_name(db, ctx.org_id, repo)
    return _commit(db, ctx, r.full_name, sha)


@router.get("/by-name/issues")
def issues_by_name(ctx: Ctx, db: DB, repo: str = Query(..., max_length=200),
                   state: Literal["open", "closed", "all"] = "open") -> list[dict]:
    r = gh_service.repository_by_name(db, ctx.org_id, repo)
    return _issues(db, ctx, r.full_name, state)


@router.get("/by-name/search")
def search_by_name(ctx: Ctx, db: DB, repo: str = Query(..., max_length=200),
                   q: str = Query(..., min_length=2, max_length=200)) -> dict:
    r = gh_service.repository_by_name(db, ctx.org_id, repo)
    return _search(db, ctx, r.full_name, q)


@router.post("/by-name/issues", status_code=status.HTTP_201_CREATED)
def create_issue_by_name(body: CreateIssueRequest, request: Request, ctx: MemberCtx, db: DB,
                         repo: str = Query(..., max_length=200)) -> dict:
    r = gh_service.repository_by_name(db, ctx.org_id, repo)
    return _create_issue(db, ctx, r.full_name, body, client_ip(request))
