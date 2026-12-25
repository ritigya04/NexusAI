# syntax=docker/dockerfile:1
FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    MODEL_CACHE_DIR=/models

COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
WORKDIR /app

# LOCAL_MODELS=false leaves out fastembed and ONNX Runtime: for EMBEDDING_PROVIDER=gemini with RERANKER=none on
# small instances such as Render's free 512 MB plan (qdrant-client imports fastembed whenever it is installed).
ARG LOCAL_MODELS=true

# Dependencies first, so code changes do not reinstall them.
COPY pyproject.toml uv.lock .python-version ./
RUN if [ "$LOCAL_MODELS" = "true" ]; then uv sync --frozen --no-dev --no-install-project; \
    else uv sync --frozen --no-dev --no-install-project --no-install-package fastembed --no-install-package onnxruntime; fi

COPY app ./app
COPY alembic ./alembic
COPY alembic.ini start.sh ./

# Download the embedding and reranker models at build time so containers start without network
# downloads (important on hosts that spin containers down when idle). Skipped when LOCAL_MODELS=false.
ARG PRELOAD_MODELS=true
ARG EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
ARG RERANKER_MODEL=Xenova/ms-marco-MiniLM-L-6-v2
RUN if [ "$PRELOAD_MODELS" = "true" ] && [ "$LOCAL_MODELS" = "true" ]; then \
      .venv/bin/python -c "from fastembed import TextEmbedding; from fastembed.rerank.cross_encoder import TextCrossEncoder; \
TextEmbedding('$EMBEDDING_MODEL', cache_dir='/models'); TextCrossEncoder('$RERANKER_MODEL', cache_dir='/models')"; \
    fi

RUN useradd --create-home --uid 1001 nexus && mkdir -p /data/uploads /models && chown -R nexus /data /models /app
USER nexus

ENV PATH="/app/.venv/bin:$PATH" PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s CMD python -c "import urllib.request,os; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/health')" || exit 1
CMD ["sh", "start.sh"]
