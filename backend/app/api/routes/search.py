from fastapi import APIRouter

from app.api.deps import DB, Ctx
from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.rag.retriever import retrieve, to_dict
from app.schemas.knowledge import SearchHit, SearchRequest, SearchResponse
from app.services.tooling import tool_execution

router = APIRouter(prefix="/search", tags=["search"])


@router.post("", response_model=SearchResponse)
def search(body: SearchRequest, ctx: Ctx, db: DB) -> SearchResponse:
    """Retrieval only (no LLM). Used by the knowledge base search box and the MCP server."""
    rate_limiter.check(f"search:{ctx.user_id}", get_settings().rate_limit_search_per_min)
    with tool_execution(ctx, "search_knowledge_base", {"query": body.query, "mode": body.mode}) as rec:
        result = retrieve(db, ctx.org_id, body.query, mode=body.mode, rerank=body.rerank, top_k=body.top_k,
                          document_ids=body.document_ids)
        rec.summary = f"{len(result.chunks)} chunks"
    return SearchResponse(query=result.query, mode=result.mode, reranked=result.reranked,
                          hits=[SearchHit(**to_dict(c)) for c in result.chunks], timings_ms=result.timings_ms,
                          candidates=result.candidates)
