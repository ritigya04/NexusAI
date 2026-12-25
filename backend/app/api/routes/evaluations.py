"""Evaluation runs and the monitoring dashboard metrics. All numbers come from stored rows."""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Query, status
from sqlalchemy import func, select

from app.api.deps import DB, Ctx, MemberCtx
from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.core.rate_limit import rate_limiter
from app.models import (
    AgentRun,
    Document,
    DocumentChunk,
    EvalRun,
    Feedback,
    Incident,
    LlmCall,
    Message,
    ToolExecution,
)
from app.schemas.common import Page
from app.schemas.operations import EvalRunCreate, EvalRunDetail, EvalRunOut
from app.services.evaluation import run_evaluation

router = APIRouter(prefix="/evaluations", tags=["evaluation & monitoring"])


@router.post("/runs", response_model=EvalRunOut, status_code=status.HTTP_202_ACCEPTED)
def create_run(body: EvalRunCreate, ctx: MemberCtx, db: DB, background: BackgroundTasks) -> EvalRunOut:
    # Each run can make two LLM calls per question, so runs are limited per organization per hour.
    rate_limiter.check(f"eval-org:{ctx.org_id}", get_settings().rate_limit_eval_org_per_hour, 3600)
    run = EvalRun(organization_id=ctx.org_id, created_by=ctx.user_id, name=body.name,
                  dataset=[i.model_dump() for i in body.items], item_count=len(body.items),
                  config={"top_k": body.top_k, "configurations": list(dict.fromkeys(body.configurations)),
                          "evaluate_generation": body.evaluate_generation})
    db.add(run)
    db.commit()
    background.add_task(run_evaluation, run.id)
    return EvalRunOut.model_validate(run)


@router.get("/runs", response_model=Page[EvalRunOut])
def list_runs(ctx: Ctx, db: DB, limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0)) -> Page[EvalRunOut]:
    stmt = select(EvalRun).where(EvalRun.organization_id == ctx.org_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(EvalRun.created_at.desc()).limit(limit).offset(offset)).all()
    return Page(items=[EvalRunOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)


@router.get("/runs/{run_id}", response_model=EvalRunDetail)
def get_run(run_id: uuid.UUID, ctx: Ctx, db: DB) -> EvalRunDetail:
    run = db.scalar(select(EvalRun).where(EvalRun.id == run_id, EvalRun.organization_id == ctx.org_id))
    if run is None:
        raise NotFoundError("Evaluation run not found")
    return EvalRunDetail.model_validate(run)


def _percentile(values: list[int], pct: float) -> int:
    if not values:
        return 0
    values = sorted(values)
    return values[min(len(values) - 1, int(round(pct * (len(values) - 1))))]


def _utc_day(moment: datetime) -> str:
    """The UTC date of a timestamp. The buckets below are UTC days, and PostgreSQL returns timestamptz values in
    the session's time zone (SQLite returns naive UTC), so convert before taking the date."""
    aware = moment if moment.tzinfo else moment.replace(tzinfo=UTC)
    return aware.astimezone(UTC).date().isoformat()


@router.get("/metrics")
def metrics(ctx: Ctx, db: DB, days: int = Query(14, ge=1, le=90)) -> dict:
    """Operational metrics for the dashboard and the Evaluation & Monitoring page."""
    org = ctx.org_id
    since = datetime.now(UTC) - timedelta(days=days)

    calls = db.execute(select(LlmCall.created_at, LlmCall.latency_ms, LlmCall.prompt_tokens,
                              LlmCall.completion_tokens, LlmCall.estimated_cost_usd, LlmCall.status, LlmCall.purpose)
                       .where(LlmCall.organization_id == org, LlmCall.created_at >= since)).all()
    answers = db.execute(select(Message.created_at, Message.latency_ms, Message.grounded)
                         .where(Message.organization_id == org, Message.role == "assistant",
                                Message.created_at >= since)).all()
    fb = dict(db.execute(select(Feedback.rating, func.count()).where(Feedback.organization_id == org,
                                                                    Feedback.created_at >= since)
                         .group_by(Feedback.rating)).all())

    daily: dict[str, dict] = {}
    for i in range(days):
        d = (since + timedelta(days=i + 1)).date().isoformat()
        daily[d] = {"date": d, "questions": 0, "tokens": 0, "cost_usd": 0.0, "avg_latency_ms": 0, "_lat": []}
    for a in answers:
        d = _utc_day(a.created_at)
        if d in daily:
            daily[d]["questions"] += 1
            if a.latency_ms:
                daily[d]["_lat"].append(a.latency_ms)
    for c in calls:
        d = _utc_day(c.created_at)
        if d in daily:
            daily[d]["tokens"] += c.prompt_tokens + c.completion_tokens
            daily[d]["cost_usd"] = round(daily[d]["cost_usd"] + c.estimated_cost_usd, 6)
    for v in daily.values():
        lat = v.pop("_lat")
        v["avg_latency_ms"] = int(sum(lat) / len(lat)) if lat else 0

    by_purpose: dict[str, dict] = {}
    for c in calls:
        p = by_purpose.setdefault(c.purpose, {"purpose": c.purpose, "calls": 0, "tokens": 0, "errors": 0})
        p["calls"] += 1
        p["tokens"] += c.prompt_tokens + c.completion_tokens
        p["errors"] += c.status != "success"

    latencies = [a.latency_ms for a in answers if a.latency_ms]
    tools = db.execute(select(ToolExecution.tool_name, ToolExecution.status, func.count(),
                              func.avg(ToolExecution.latency_ms))
                       .where(ToolExecution.organization_id == org, ToolExecution.created_at >= since)
                       .group_by(ToolExecution.tool_name, ToolExecution.status)).all()
    tool_stats: dict[str, dict] = {}
    for name, st, count, avg in tools:
        t = tool_stats.setdefault(name, {"tool": name, "success": 0, "error": 0, "avg_latency_ms": 0})
        t[st if st in ("success", "error") else "error"] += count
        t["avg_latency_ms"] = int(avg or 0)

    def count_by(model, column):
        return dict(db.execute(select(column, func.count()).where(model.organization_id == org)
                               .group_by(column)).all())

    latest_eval = db.scalar(select(EvalRun).where(EvalRun.organization_id == org, EvalRun.status == "completed")
                            .order_by(EvalRun.created_at.desc()).limit(1))
    return {
        "window_days": days,
        "totals": {
            "documents": db.scalar(select(func.count()).select_from(Document)
                                   .where(Document.organization_id == org)) or 0,
            "chunks": db.scalar(select(func.count()).select_from(DocumentChunk)
                                .where(DocumentChunk.organization_id == org)) or 0,
            "questions": len(answers),
            "grounded_rate": round(sum(1 for a in answers if a.grounded) / len(answers), 4) if answers else None,
            "llm_calls": len(calls),
            "llm_errors": sum(1 for c in calls if c.status != "success"),
            "prompt_tokens": sum(c.prompt_tokens for c in calls),
            "completion_tokens": sum(c.completion_tokens for c in calls),
            "estimated_cost_usd": round(sum(c.estimated_cost_usd for c in calls), 4),
            "avg_answer_latency_ms": int(sum(latencies) / len(latencies)) if latencies else None,
            "p95_answer_latency_ms": _percentile(latencies, 0.95) if latencies else None,
            "feedback_up": fb.get(1, 0), "feedback_down": fb.get(-1, 0),
        },
        "documents_by_status": count_by(Document, Document.status),
        "incidents_by_status": count_by(Incident, Incident.status),
        "incidents_by_category": count_by(Incident, Incident.category),
        "agent_runs_by_status": count_by(AgentRun, AgentRun.status),
        "daily": list(daily.values()),
        "llm_by_purpose": sorted(by_purpose.values(), key=lambda x: -x["calls"]),
        "tools": sorted(tool_stats.values(), key=lambda x: -(x["success"] + x["error"])),
        "latest_evaluation": {"id": str(latest_eval.id), "name": latest_eval.name, "summary": latest_eval.summary,
                              "created_at": latest_eval.created_at.isoformat()} if latest_eval else None,
    }

