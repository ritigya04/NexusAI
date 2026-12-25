"""Chat (streaming), conversations and feedback."""

import uuid

from fastapi import APIRouter, Query, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select

from app.api.deps import DB, Ctx
from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.core.rate_limit import rate_limiter
from app.models import Conversation, Feedback, Message
from app.schemas.chat import (
    ChatRequest,
    ConversationDetail,
    ConversationOut,
    FeedbackOut,
    FeedbackRequest,
    MessageOut,
    RenameConversationRequest,
)
from app.schemas.common import Page
from app.services import chat as chat_service

router = APIRouter(tags=["chat"])


@router.post("/chat/stream")
def chat_stream(body: ChatRequest, ctx: Ctx, db: DB) -> StreamingResponse:
    """Ask a question. Responds with Server-Sent Events:

    `start` -> `sources` -> `token`* -> `done`, or `error` at any point.
    """
    s = get_settings()
    rate_limiter.check_all((f"chat:{ctx.user_id}", s.rate_limit_chat_per_min, 60),
                           (f"chat-org:{ctx.org_id}", s.rate_limit_chat_org_per_min, 60))
    conv, user_msg = chat_service.start_turn(db, ctx.org_id, ctx.user_id, body.conversation_id, body.message)
    stream = chat_service.stream_answer(ctx.org_id, ctx.user_id, conv.id, user_msg.id, body.message,
                                        body.document_ids)
    return StreamingResponse(stream, media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


@router.get("/conversations", response_model=Page[ConversationOut])
def list_conversations(ctx: Ctx, db: DB, q: str | None = Query(None, max_length=200),
                       limit: int = Query(30, ge=1, le=100), offset: int = Query(0, ge=0)) -> Page[ConversationOut]:
    stmt = select(Conversation).where(Conversation.organization_id == ctx.org_id,
                                      Conversation.user_id == ctx.user_id)
    if q:
        stmt = stmt.where(func.lower(Conversation.title).like(f"%{q.lower()}%"))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Conversation.updated_at.desc()).limit(limit).offset(offset)).all()
    return Page(items=[ConversationOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)


@router.get("/conversations/{conversation_id}", response_model=ConversationDetail)
def get_conversation(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> ConversationDetail:
    conv = chat_service.get_conversation(db, ctx.org_id, ctx.user_id, conversation_id)
    ratings = dict(db.execute(select(Feedback.message_id, Feedback.rating).join(
        Message, Message.id == Feedback.message_id).where(Message.conversation_id == conv.id,
                                                          Feedback.user_id == ctx.user_id)).all())
    messages = [MessageOut.model_validate(m).model_copy(update={"feedback": ratings.get(m.id)})
                for m in conv.messages]
    return ConversationDetail(**ConversationOut.model_validate(conv).model_dump(), messages=messages)


@router.patch("/conversations/{conversation_id}", response_model=ConversationOut)
def rename_conversation(conversation_id: uuid.UUID, body: RenameConversationRequest, ctx: Ctx,
                        db: DB) -> ConversationOut:
    conv = chat_service.get_conversation(db, ctx.org_id, ctx.user_id, conversation_id)
    conv.title = body.title.strip()
    db.commit()
    return ConversationOut.model_validate(conv)


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(conversation_id: uuid.UUID, ctx: Ctx, db: DB) -> Response:
    conv = chat_service.get_conversation(db, ctx.org_id, ctx.user_id, conversation_id)
    db.delete(conv)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/feedback", response_model=FeedbackOut)
def give_feedback(body: FeedbackRequest, ctx: Ctx, db: DB) -> FeedbackOut:
    msg = db.scalar(select(Message).join(Conversation, Conversation.id == Message.conversation_id).where(
        Message.id == body.message_id, Message.organization_id == ctx.org_id,
        Conversation.user_id == ctx.user_id, Message.role == "assistant"))
    if msg is None:
        raise NotFoundError("Message not found")
    fb = db.scalar(select(Feedback).where(Feedback.message_id == msg.id, Feedback.user_id == ctx.user_id))
    if fb is None:
        fb = Feedback(organization_id=ctx.org_id, message_id=msg.id, user_id=ctx.user_id, rating=body.rating,
                      comment=body.comment)
        db.add(fb)
    else:
        fb.rating, fb.comment = body.rating, body.comment
    db.commit()
    return FeedbackOut.model_validate(fb)
