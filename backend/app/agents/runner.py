"""Runs investigation graphs and persists their lifecycle in `agent_runs`.

Checkpointing: with PostgreSQL the graph state is stored by LangGraph's PostgresSaver, so a run waiting for
approval survives a backend restart. With other databases (tests) an in-memory saver is used, and if its state
is gone the approved actions are executed directly from the stored proposal (same code path).
"""

import logging
import threading
import uuid
from datetime import UTC, datetime
from typing import Any

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from sqlalchemy.orm import Session

from app.agents import investigation
from app.core.config import get_settings
from app.core.errors import ConflictError
from app.db.session import session_factory
from app.models import AgentRun, Incident, Repository

logger = logging.getLogger("nexusai.agent.runner")

_checkpointer: Any = None
_lock = threading.Lock()


def get_checkpointer() -> Any:
    global _checkpointer
    with _lock:
        if _checkpointer is None:
            url = get_settings().database_url
            if url.startswith("postgresql"):
                try:
                    from langgraph.checkpoint.postgres import PostgresSaver
                    from psycopg.rows import dict_row
                    from psycopg_pool import ConnectionPool

                    pool = ConnectionPool(url.replace("postgresql+psycopg://", "postgresql://"), max_size=4,
                                          kwargs={"autocommit": True, "prepare_threshold": 0,
                                                  "row_factory": dict_row}, open=True)
                    saver = PostgresSaver(pool)
                    saver.setup()
                    _checkpointer = saver
                except Exception:
                    logger.exception("PostgresSaver unavailable, falling back to in-memory checkpoints")
                    _checkpointer = InMemorySaver()
            else:
                _checkpointer = InMemorySaver()
        return _checkpointer


def set_checkpointer(saver: Any) -> None:
    global _checkpointer
    _checkpointer = saver


def create_run(db: Session, ctx, incident: Incident) -> AgentRun:
    active = db.query(AgentRun).filter(AgentRun.incident_id == incident.id,
                                       AgentRun.status.in_(("queued", "running", "awaiting_approval"))).first()
    if active:
        raise ConflictError("An investigation is already in progress for this incident",
                            details={"agent_run_id": str(active.id)})
    run = AgentRun(organization_id=ctx.org_id, user_id=ctx.user_id, incident_id=incident.id, status="queued")
    db.add(run)
    db.commit()
    return run


def _initial_state(db: Session, run: AgentRun) -> dict:
    inc = db.get(Incident, run.incident_id)
    assert inc is not None
    repo = db.get(Repository, inc.repository_id) if inc.repository_id else None
    return {
        "run_id": str(run.id), "org_id": str(run.organization_id), "user_id": str(run.user_id),
        "incident_id": str(inc.id), "errors": [],
        "incident": {"title": inc.title, "description": inc.description, "severity": inc.severity,
                     "service": inc.service, "environment": inc.environment, "logs": inc.logs[-60_000:],
                     "repository_full_name": repo.full_name if repo else None},
    }


def _config(run_id: uuid.UUID) -> dict:
    return {"configurable": {"thread_id": str(run_id)}}


def _apply_result(run_id: uuid.UUID, result: dict) -> None:
    with session_factory()() as db:
        run = db.get(AgentRun, run_id)
        if run is None:
            return
        if "__interrupt__" in result:
            run.status = "awaiting_approval"
            run.current_step = "await_approval"
            run.proposed_actions = result.get("proposed_actions", [])
        else:
            run.status = "completed"
            run.finished_at = datetime.now(UTC)
            report = result.get("report", {})
            run.result = {"summary": report.get("summary"), "mode": report.get("mode"),
                          "errors": result.get("errors", []),
                          "counts": {k: len(report.get(k, [])) for k in
                                     ("verified_facts", "hypotheses", "recommended_actions")}}
            run.proposed_actions = result.get("executed_actions") or result.get("proposed_actions", [])
        db.commit()


def _fail(run_id: uuid.UUID, message: str) -> None:
    with session_factory()() as db:
        run = db.get(AgentRun, run_id)
        if run:
            run.status, run.error, run.finished_at = "failed", message[:1000], datetime.now(UTC)
            db.commit()


def execute_run(run_id: uuid.UUID) -> None:
    try:
        with session_factory()() as db:
            run = db.get(AgentRun, run_id)
            if run is None or run.status != "queued":
                return
            run.status, run.started_at, run.current_step = "running", datetime.now(UTC), "parse_logs"
            db.commit()
            state = _initial_state(db, run)
        graph = investigation.build_graph(get_checkpointer())
        result = graph.invoke(state, _config(run_id))
        _apply_result(run_id, result)
    except Exception as exc:
        logger.exception("agent run failed")
        _fail(run_id, getattr(exc, "message", None) or f"Investigation failed: {type(exc).__name__}")


def resume_run(run_id: uuid.UUID, approved_ids: list[str], comment: str | None, decided_by: uuid.UUID) -> None:
    decision = {"approved_action_ids": approved_ids, "comment": comment, "decided_by": str(decided_by)}
    try:
        with session_factory()() as db:
            run = db.get(AgentRun, run_id)
            assert run is not None
            run.status = "running"
            db.commit()
            proposed = list(run.proposed_actions)
            state = _initial_state(db, run)
        saver = get_checkpointer()
        graph = investigation.build_graph(saver)
        if graph.get_state(_config(run_id)).next:
            result = graph.invoke(Command(resume=decision), _config(run_id))
        else:
            # Checkpoint lost (e.g. in-memory saver after a restart): execute approved actions directly.
            logger.warning("checkpoint missing for run %s; executing approved actions without graph", run_id)
            state["proposed_actions"] = proposed
            executed = investigation.execute_approved(state, set(approved_ids))
            result = {"executed_actions": executed, "report": {}, "errors": state.get("errors", [])}
        _apply_result(run_id, result)
    except Exception as exc:
        logger.exception("agent resume failed")
        _fail(run_id, getattr(exc, "message", None) or f"Resume failed: {type(exc).__name__}")
