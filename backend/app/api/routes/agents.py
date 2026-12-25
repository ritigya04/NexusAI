import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, Query, Request
from sqlalchemy import func, select

from app.agents.runner import resume_run
from app.api.deps import DB, Ctx, MemberCtx, client_ip
from app.core.errors import ConflictError, NotFoundError
from app.models import AgentRun, Incident, ToolExecution
from app.schemas.common import Page
from app.schemas.operations import AgentRunOut, ApprovalRequest, ToolExecutionOut
from app.services import audit

router = APIRouter(prefix="/agents", tags=["agents"])


def _run(db, ctx, run_id: uuid.UUID) -> AgentRun:
    run = db.scalar(select(AgentRun).where(AgentRun.id == run_id, AgentRun.organization_id == ctx.org_id))
    if run is None:
        raise NotFoundError("Agent run not found")
    return run


@router.get("/runs", response_model=Page[AgentRunOut])
def list_runs(ctx: Ctx, db: DB, incident_id: uuid.UUID | None = None, status: str | None = Query(None, max_length=24),
              limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0)) -> Page[AgentRunOut]:
    stmt = select(AgentRun).where(AgentRun.organization_id == ctx.org_id)
    if incident_id:
        stmt = stmt.where(AgentRun.incident_id == incident_id)
    if status:
        stmt = stmt.where(AgentRun.status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AgentRun.created_at.desc()).limit(limit).offset(offset)).all()
    return Page(items=[AgentRunOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)


@router.get("/runs/{run_id}")
def get_run(run_id: uuid.UUID, ctx: Ctx, db: DB) -> dict:
    run = _run(db, ctx, run_id)
    tools = db.scalars(select(ToolExecution).where(ToolExecution.agent_run_id == run.id,
                                                   ToolExecution.organization_id == ctx.org_id)
                       .order_by(ToolExecution.created_at)).all()
    incident = db.get(Incident, run.incident_id) if run.incident_id else None
    return {**AgentRunOut.model_validate(run).model_dump(mode="json"),
            "incident_title": incident.title if incident else None,
            "tool_executions": [ToolExecutionOut.model_validate(t).model_dump(mode="json") for t in tools]}


@router.post("/runs/{run_id}/approval", response_model=AgentRunOut)
def approve(run_id: uuid.UUID, body: ApprovalRequest, request: Request, ctx: MemberCtx, db: DB,
            background: BackgroundTasks) -> AgentRunOut:
    """Human-in-the-loop decision. Only listed action ids are executed; everything else is rejected."""
    run = _run(db, ctx, run_id)
    if run.status != "awaiting_approval":
        raise ConflictError("This run is not waiting for approval")
    valid = {a["id"] for a in run.proposed_actions}
    approved = [a for a in body.approved_action_ids if a in valid]
    audit.record(db, "agent.approval", org_id=ctx.org_id, user_id=ctx.user_id, target_type="agent_run",
                 target_id=run.id, details={"approved": approved, "proposed": sorted(valid)}, ip=client_ip(request))
    background.add_task(resume_run, run.id, approved, body.comment, ctx.user_id)
    return AgentRunOut.model_validate(run)


@router.post("/runs/{run_id}/cancel", response_model=AgentRunOut)
def cancel(run_id: uuid.UUID, ctx: MemberCtx, db: DB) -> AgentRunOut:
    run = _run(db, ctx, run_id)
    if run.status not in ("queued", "awaiting_approval"):
        raise ConflictError("Only queued or waiting runs can be cancelled")
    run.status, run.finished_at = "cancelled", datetime.now(UTC)
    db.commit()
    return AgentRunOut.model_validate(run)


@router.get("/tool-executions", response_model=Page[ToolExecutionOut])
def tool_executions(ctx: Ctx, db: DB, source: str | None = Query(None, max_length=16),
                    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> Page[ToolExecutionOut]:
    stmt = select(ToolExecution).where(ToolExecution.organization_id == ctx.org_id)
    if source:
        stmt = stmt.where(ToolExecution.source == source)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(ToolExecution.created_at.desc()).limit(limit).offset(offset)).all()
    return Page(items=[ToolExecutionOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)
