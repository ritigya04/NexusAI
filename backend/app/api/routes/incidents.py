import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Query, Request, Response, status

from app.api.deps import DB, Ctx, MemberCtx, client_ip
from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.incidents.log_parser import MAX_LOG_CHARS
from app.models import Incident
from app.schemas.common import Page
from app.schemas.operations import (
    AgentRunOut,
    IncidentCreate,
    IncidentDetail,
    IncidentLogsOut,
    IncidentOut,
    IncidentUpdate,
    SimilarIncident,
    SimilarIncidentsRequest,
)
from app.services import audit, incidents
from app.services.github import get_repository
from app.services.tooling import tool_execution

router = APIRouter(prefix="/incidents", tags=["incidents"])

LOG_EXPORT_LIMIT = 50_000


def _out(inc: Incident) -> IncidentOut:
    return IncidentOut.model_validate(inc).model_copy(update={"has_report": bool(inc.report)})


def _detail(inc: Incident) -> IncidentDetail:
    return IncidentDetail(**_out(inc).model_dump(), logs=inc.logs, log_analysis=inc.log_analysis or {},
                          report=inc.report or {}, resolution=inc.resolution)


@router.post("", response_model=IncidentDetail, status_code=status.HTTP_201_CREATED)
def create(body: IncidentCreate, request: Request, ctx: MemberCtx, db: DB) -> IncidentDetail:
    if body.repository_id:
        get_repository(db, ctx.org_id, body.repository_id)  # must belong to this org
    inc = incidents.create_incident(db, ctx.org_id, ctx.user_id, **body.model_dump())
    audit.record(db, "incident.create", org_id=ctx.org_id, user_id=ctx.user_id, target_type="incident",
                 target_id=inc.id, ip=client_ip(request))
    return _detail(inc)


@router.get("", response_model=Page[IncidentOut])
def list_incidents(ctx: Ctx, db: DB, q: str | None = Query(None, max_length=200),
                   status_filter: Literal["open", "investigating", "mitigated", "resolved"] | None = Query(
                       None, alias="status"),
                   severity: Literal["sev1", "sev2", "sev3", "sev4"] | None = None,
                   limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0)) -> Page[IncidentOut]:
    rows, total = incidents.list_incidents(db, ctx.org_id, q=q, status=status_filter, severity=severity,
                                           limit=limit, offset=offset)
    return Page(items=[_out(r) for r in rows], total=total, limit=limit, offset=offset)


@router.post("/similar", response_model=list[SimilarIncident])
def search_similar(body: SimilarIncidentsRequest, ctx: Ctx, db: DB) -> list[SimilarIncident]:
    rate_limiter.check(f"search:{ctx.user_id}", get_settings().rate_limit_search_per_min)
    with tool_execution(ctx, "search_incidents", {"query": body.query}) as rec:
        found = incidents.similar_incidents(db, ctx.org_id, body.query, limit=body.limit)
        rec.summary = f"{len(found)} incidents"
    return [SimilarIncident(id=i.id, title=i.title, status=i.status, severity=i.severity, category=i.category,
                            resolution=i.resolution, score=round(s, 4), created_at=i.created_at) for i, s in found]


@router.get("/{incident_id}", response_model=IncidentDetail)
def get(incident_id: uuid.UUID, ctx: Ctx, db: DB) -> IncidentDetail:
    return _detail(incidents.get_incident(db, ctx.org_id, incident_id))


@router.get("/{incident_id}/logs", response_model=IncidentLogsOut)
def get_logs(incident_id: uuid.UUID, ctx: Ctx, db: DB) -> IncidentLogsOut:
    """Deployment/runtime logs attached to an incident (used by the MCP `get_deployment_logs` tool)."""
    with tool_execution(ctx, "get_deployment_logs", {"incident_id": str(incident_id)}) as rec:
        inc = incidents.get_incident(db, ctx.org_id, incident_id)
        logs = inc.logs or ""
        rec.summary = f"{len(logs)} chars"
    return IncidentLogsOut(incident_id=inc.id, title=inc.title, service=inc.service, environment=inc.environment,
                           logs=logs[-LOG_EXPORT_LIMIT:], truncated=len(logs) > min(LOG_EXPORT_LIMIT, MAX_LOG_CHARS))


@router.get("/{incident_id}/similar", response_model=list[SimilarIncident])
def similar_to(incident_id: uuid.UUID, ctx: Ctx, db: DB) -> list[SimilarIncident]:
    inc = incidents.get_incident(db, ctx.org_id, incident_id)
    found = incidents.similar_incidents(db, ctx.org_id, incidents.incident_text(inc), exclude=inc.id)
    return [SimilarIncident(id=i.id, title=i.title, status=i.status, severity=i.severity, category=i.category,
                            resolution=i.resolution, score=round(s, 4), created_at=i.created_at) for i, s in found]


@router.patch("/{incident_id}", response_model=IncidentDetail)
def update(incident_id: uuid.UUID, body: IncidentUpdate, request: Request, ctx: MemberCtx,
           db: DB) -> IncidentDetail:
    inc = incidents.get_incident(db, ctx.org_id, incident_id)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("repository_id"):
        get_repository(db, ctx.org_id, changes["repository_id"])
    inc = incidents.update_incident(db, inc, changes)
    audit.record(db, "incident.update", org_id=ctx.org_id, user_id=ctx.user_id, target_type="incident",
                 target_id=inc.id, details={"fields": sorted(changes)}, ip=client_ip(request))
    return _detail(inc)


@router.delete("/{incident_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete(incident_id: uuid.UUID, request: Request, ctx: MemberCtx, db: DB) -> Response:
    inc = incidents.get_incident(db, ctx.org_id, incident_id)
    incidents.delete_incident(db, inc)
    audit.record(db, "incident.delete", org_id=ctx.org_id, user_id=ctx.user_id, target_type="incident",
                 target_id=incident_id, ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{incident_id}/investigate", response_model=AgentRunOut, status_code=status.HTTP_202_ACCEPTED)
def investigate(incident_id: uuid.UUID, request: Request, ctx: MemberCtx, db: DB,
                background: BackgroundTasks) -> AgentRunOut:
    """Start the LangGraph investigation agent for this incident. Poll /agents/runs/{id} for progress."""
    s = get_settings()
    rate_limiter.check_all((f"investigate:{ctx.user_id}", s.rate_limit_investigate_per_min, 60),
                           (f"investigate-org:{ctx.org_id}", s.rate_limit_investigate_org_per_hour, 3600))
    from app.agents.runner import create_run, execute_run

    inc = incidents.get_incident(db, ctx.org_id, incident_id)
    run = create_run(db, ctx, inc)
    audit.record(db, "agent.run_start", org_id=ctx.org_id, user_id=ctx.user_id, target_type="agent_run",
                 target_id=run.id, details={"incident_id": str(inc.id)}, ip=client_ip(request))
    background.add_task(execute_run, run.id)
    return AgentRunOut.model_validate(run)
