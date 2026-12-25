# syntax=docker/dockerfile:1
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY nexus_mcp ./nexus_mcp
RUN useradd --uid 1001 nexus
USER nexus
ENV PATH="/app/.venv/bin:$PATH" MCP_HOST=0.0.0.0 MCP_PORT=8765
EXPOSE 8765
CMD ["python", "-m", "nexus_mcp", "--transport", "streamable-http"]
