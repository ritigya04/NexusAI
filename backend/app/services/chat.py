"""The knowledge assistant: conversational RAG with streaming and citations.

Flow for one user message:
  1. Store the user message.
  2. If there is history, rewrite the question into a standalone query (follow-up support).
  3. Hybrid retrieval + reranking, scoped to the organization.
  4. No evidence -> answer "insufficient information" without calling the LLM (no hallucination risk).
  5. Otherwise stream a grounded answer that cites [S1]..[Sn].
  6. Map citations back to documents/pages, store the assistant message with retrieval diagnostics.
"""

import contextvars
import json
import logging
import queue
import re
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, NotFoundError
from app.db.session import session_factory
from app.llm.client import ChatTurn, Usage, complete_tracked, get_llm, parse_json, record_call
from app.models import Conversation, Message
from app.rag import prompts
from app.rag.retriever import RetrievedChunk, retrieve

logger = logging.getLogger("nexusai.chat")

HISTORY_TURNS = 6
_CITATION = re.compile(r"\[S(\d+)\]")
# SSE comment line. Browsers ignore it; it keeps proxies (Next.js closes a silent proxied request after
# 30 s by default, nginx after 60 s) from dropping the stream while the model is still thinking.
KEEPALIVE = ": keep-alive\n\n"
KEEPALIVE_SECONDS = 10.0


def pump[T](source: Iterator[T], interval: float = KEEPALIVE_SECONDS) -> Iterator[T | None]:
    """Iterate `source` on a worker thread. Yields its items, and None after each `interval` of silence
    so the caller can send a keep-alive. Exceptions from `source` are re-raised in the caller."""
    q: queue.Queue[tuple[str, object]] = queue.Queue()

    def worker() -> None:
        try:
            for item in source:
                q.put(("item", item))
            q.put(("end", None))
        except BaseException as exc:  # noqa: BLE001 - handed to the caller's thread
            q.put(("error", exc))

    threading.Thread(target=contextvars.copy_context().run, args=(worker,), daemon=True).start()
    while True:
        try:
            kind, value = q.get(timeout=interval)
        except queue.Empty:
            yield None
            continue
        if kind == "item":
            yield value  # type: ignore[misc]
        elif kind == "end":
            return
        else:
            raise value  # type: ignore[misc]


def _once[T](fn: Callable[[], T]) -> Iterator[T]:
    yield fn()


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def get_conversation(db: Session, org_id: uuid.UUID, user_id: uuid.UUID, conv_id: uuid.UUID) -> Conversation:
    conv = db.scalar(select(Conversation).where(Conversation.id == conv_id, Conversation.organization_id == org_id,
                                                Conversation.user_id == user_id))
    if conv is None:
        raise NotFoundError("Conversation not found")
    return conv


def source_payload(chunks: list[RetrievedChunk]) -> list[dict]:
    return [{"id": f"S{i}", "chunk_id": c.chunk_id, "document_id": c.document_id, "title": c.title,
             "page": c.page, "section": c.section, "snippet": c.text[:600],
             "score": round(c.rerank_score if c.rerank_score is not None else c.score, 4)}
            for i, c in enumerate(chunks, start=1)]


REFUSAL_PREFIX = "i don't have enough information"


def is_refusal(answer: str) -> bool:
    return answer.strip().lower().replace("’", "'").startswith(REFUSAL_PREFIX)


def extract_citations(answer: str, sources: list[dict]) -> list[dict]:
    """Return the sources actually cited in the answer; ignores ids the model invented (e.g. [S99])."""
    cited = []
    seen = set()
    for m in _CITATION.finditer(answer):
        n = int(m.group(1))
        if n in seen or not (1 <= n <= len(sources)):
            continue
        seen.add(n)
        cited.append(sources[n - 1])
    return cited


def _history(db: Session, conv_id: uuid.UUID, exclude: uuid.UUID) -> list[ChatTurn]:
    rows = db.scalars(select(Message).where(Message.conversation_id == conv_id, Message.id != exclude,
                                            Message.status == "complete")
                      .order_by(Message.created_at.desc()).limit(HISTORY_TURNS)).all()
    return [ChatTurn(role=m.role, content=m.content[:2000]) for m in reversed(rows)]  # type: ignore[arg-type]


def rewrite_query(org_id: uuid.UUID, user_id: uuid.UUID, history: list[ChatTurn], question: str) -> str:
    if not history:
        return question
    transcript = "\n".join(f"{t.role.upper()}: {t.content[:600]}" for t in history)
    try:
        result = complete_tracked(org_id, user_id, "query_rewrite", prompts.REWRITE_SYSTEM,
                                  [ChatTurn("user", f"Conversation:\n{transcript}\n\nLatest question: {question}")],
                                  json_mode=True, temperature=0.0)
        rewritten = str(parse_json(result.text).get("query", "")).strip()
        return rewritten[:500] or question
    except AppError:
        logger.warning("query rewrite failed; using original question")
        return question


def start_turn(db: Session, org_id: uuid.UUID, user_id: uuid.UUID, conversation_id: uuid.UUID | None,
               question: str) -> tuple[Conversation, Message]:
    if conversation_id:
        conv = get_conversation(db, org_id, user_id, conversation_id)
    else:
        title = re.sub(r"\s+", " ", question).strip()
        conv = Conversation(organization_id=org_id, user_id=user_id,
                            title=title[:80] + ("…" if len(title) > 80 else ""))
        db.add(conv)
        db.flush()
    msg = Message(conversation_id=conv.id, organization_id=org_id, role="user", content=question)
    db.add(msg)
    conv.updated_at = datetime.now(UTC)
    db.commit()
    return conv, msg


def stream_answer(org_id: uuid.UUID, user_id: uuid.UUID, conv_id: uuid.UUID, user_msg_id: uuid.UUID,
                  question: str, document_ids: list[uuid.UUID] | None = None) -> Iterator[str]:
    """Generator for the SSE response. Uses its own DB session (the request session may be closed)."""
    started = time.perf_counter()
    db = session_factory()()
    answer_parts: list[str] = []
    try:
        yield sse("start", {"conversation_id": str(conv_id), "user_message_id": str(user_msg_id)})
        llm = get_llm()  # fail fast with a clear "not configured" error
        history = _history(db, conv_id, user_msg_id)
        query = question
        for rewritten in pump(_once(lambda: rewrite_query(org_id, user_id, history, question))):
            if rewritten is None:
                yield KEEPALIVE
            else:
                query = rewritten
        result = retrieve(db, org_id, query, document_ids=document_ids)
        sources = source_payload(result.chunks)
        yield sse("sources", {"query": query, "rewritten": query != question, "sources": sources})

        usage = Usage()
        if not result.chunks:
            answer_parts.append(prompts.INSUFFICIENT_ANSWER)
            yield sse("token", {"text": prompts.INSUFFICIENT_ANSWER})
        else:
            gen_start = time.perf_counter()
            turns = [*history[-4:], ChatTurn("user", prompts.answer_prompt(question, result.chunks))]
            try:
                for delta in pump(llm.stream(prompts.ANSWER_SYSTEM, turns, usage)):
                    if delta is None:
                        yield KEEPALIVE
                        continue
                    answer_parts.append(delta)
                    yield sse("token", {"text": delta})
            finally:
                record_call(org_id, user_id, "chat_answer", llm.model, usage,
                            int((time.perf_counter() - gen_start) * 1000),
                            "success" if answer_parts else "error")

        answer = "".join(answer_parts).strip()
        citations = extract_citations(answer, sources)
        # An answer that opens with the refusal sentence is not grounded, even if it cites the passage it
        # found insufficient; otherwise refusals would inflate the "grounded answers" metric.
        grounded = bool(citations) and not is_refusal(answer)
        latency = int((time.perf_counter() - started) * 1000)
        msg = Message(conversation_id=conv_id, organization_id=org_id, role="assistant", content=answer,
                      citations=citations, grounded=grounded, latency_ms=latency,
                      retrieval={**result.debug(), "rewritten_query": query, "sources": sources,
                                 "usage": {"prompt_tokens": usage.prompt_tokens,
                                           "completion_tokens": usage.completion_tokens}})
        db.add(msg)
        conv = db.get(Conversation, conv_id)
        if conv:
            conv.updated_at = datetime.now(UTC)
        db.commit()
        yield sse("done", {"message_id": str(msg.id), "citations": citations, "grounded": grounded,
                           "latency_ms": latency, "usage": {"prompt_tokens": usage.prompt_tokens,
                                                            "completion_tokens": usage.completion_tokens}})
    except AppError as exc:
        db.rollback()
        partial = "".join(answer_parts).strip()
        if partial:
            db.add(Message(conversation_id=conv_id, organization_id=org_id, role="assistant", content=partial,
                           status="error", grounded=False))
            db.commit()
        yield sse("error", {"code": exc.code, "message": exc.message})
    except Exception:
        db.rollback()
        logger.exception("chat stream failed")
        yield sse("error", {"code": "internal_error", "message": "The assistant failed to respond"})
    finally:
        db.close()
