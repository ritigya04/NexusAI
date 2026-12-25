"""FastAPI application factory."""

import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.routes import (
    agents,
    analytics,
    auth,
    chat,
    documents,
    evaluations,
    github,
    incidents,
    organizations,
    search,
    tokens,
    users,
)
from app.core.config import get_settings
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging
from app.core.middleware import RequestGuardMiddleware, SecurityHeadersMiddleware
from app.db.session import get_engine
from app.llm.client import llm_available
from app.rag.vector_store import get_vector_store

logger = logging.getLogger("nexusai")


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    settings.validate_for_production()
    logger.info("starting", extra={"fields": {"env": settings.environment, "llm": settings.gemini_model,
                                              "embedding": settings.embedding_model}})
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    app = FastAPI(
        title="NexusAI API",
        version="0.1.0",
        description="Enterprise knowledge and incident intelligence copilot.",
        lifespan=lifespan,
        # Interactive docs reveal every route and schema; serve them only outside production.
        docs_url=None if settings.environment == "production" else "/docs",
        redoc_url=None if settings.environment == "production" else "/redoc",
        openapi_url=None if settings.environment == "production" else "/openapi.json",
    )
    install_error_handlers(app)
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"], allow_headers=["Content-Type", "Authorization"],
    )

    # Outermost first: headers wrap everything, then the guard rejects floods and oversized bodies before
    # CORS, routing and body parsing run.
    app.add_middleware(RequestGuardMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)

    api = APIRouter(prefix=settings.api_prefix)
    for module in (auth, users, organizations, tokens, documents, search, chat, incidents, github, agents,
                   evaluations, analytics):
        api.include_router(module.router)
    app.include_router(api)

    @app.get("/health", tags=["health"])
    def health() -> dict:
        """Liveness: the process is up."""
        return {"status": "ok"}

    @app.get("/health/ready", tags=["health"])
    def ready() -> JSONResponse:
        """Readiness: dependencies are reachable. Used by Docker and the hosting platform."""
        checks: dict[str, str] = {}
        try:
            with get_engine().connect() as conn:
                conn.execute(text("SELECT 1"))
            checks["database"] = "ok"
        except Exception:
            checks["database"] = "unavailable"
        checks["qdrant"] = "ok" if get_vector_store().ping() else "unavailable"
        checks["llm"] = "configured" if llm_available() else "not_configured"
        healthy = checks["database"] == "ok" and checks["qdrant"] == "ok"
        body = {"status": "ok" if healthy else "degraded", "checks": checks}
        return JSONResponse(body, status_code=200 if healthy else 503)

    return app


app = create_app()
