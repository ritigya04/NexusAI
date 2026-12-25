#!/bin/sh
# Container entrypoint: apply migrations, then serve. One worker keeps memory low on free tiers; the
# in-process rate limiter and BM25 cache assume a single process (see docs/DEPLOYMENT_GUIDE.md).
set -e
alembic upgrade head
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips="*"
