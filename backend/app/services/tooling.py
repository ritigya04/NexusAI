"""Tool execution logging.

Every tool call made by the investigation agent or by an MCP client (API-token requests) is recorded in
`tool_executions` with its input, a short output summary, status and latency. Interactive UI requests
are not logged here (they are ordinary API traffic).
"""

import logging
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from app.db.session import session_factory
from app.models import ToolExecution

logger = logging.getLogger("nexusai.tools")


@dataclass
class ToolRecord:
    summary: str | None = None


def record_tool(org_id: uuid.UUID, user_id: uuid.UUID | None, tool: str, source: str, status: str,
                inputs: dict[str, Any], *, summary: str | None = None, error: str | None = None,
                latency_ms: int = 0, agent_run_id: uuid.UUID | None = None) -> None:
    try:
        with session_factory()() as db:
            db.add(ToolExecution(organization_id=org_id, user_id=user_id, agent_run_id=agent_run_id,
                                 tool_name=tool, source=source, status=status,
                                 input={k: (v if isinstance(v, int | float | bool) or v is None else str(v)[:500])
                                        for k, v in inputs.items()},
                                 output_summary=(summary or "")[:1000] or None, error=(error or "")[:1000] or None,
                                 latency_ms=latency_ms))
            db.commit()
    except Exception:
        logger.exception("failed to record tool execution")


@contextmanager
def tool_execution(ctx, tool: str, inputs: dict[str, Any]) -> Iterator[ToolRecord]:
    """Log the wrapped block as an MCP tool execution when the caller authenticated with an API token."""
    rec = ToolRecord()
    if ctx.via != "token":
        yield rec
        return
    start = time.perf_counter()
    try:
        yield rec
    except Exception as exc:
        record_tool(ctx.org_id, ctx.user_id, tool, "mcp", "error", inputs, error=str(exc),
                    latency_ms=int((time.perf_counter() - start) * 1000))
        raise
    record_tool(ctx.org_id, ctx.user_id, tool, "mcp", "success", inputs, summary=rec.summary,
                latency_ms=int((time.perf_counter() - start) * 1000))
