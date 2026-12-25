"""Load the sample documents and incidents into an existing NexusAI account, for demos.

    uv run --project backend python evaluation/scripts/seed_demo.py --email you@example.com --password '...'

The data is fictional and clearly sample content; it lives in evaluation/sample_docs.
"""

import argparse
import time
from pathlib import Path

from nexus_client import Nexus

ROOT = Path(__file__).resolve().parents[1]

POOL_LOGS = """2026-12-18T14:02:11Z INFO checkout deploy v3.8.0 started serving traffic
2026-12-18T14:05:42Z WARN p95 latency 2400ms above SLO
2026-12-18T14:06:03Z ERROR sqlalchemy.exc.TimeoutError: QueuePool limit of size 10 overflow 0 reached, connection timed out, timeout 30
2026-12-18T14:06:04Z ERROR sqlalchemy.exc.TimeoutError: QueuePool limit of size 10 overflow 0 reached, connection timed out, timeout 30
2026-12-18T14:06:09Z ERROR request failed status=503 path=/api/checkout
Traceback (most recent call last):
  File "/app/checkout/db.py", line 42, in get_session
  File "/app/checkout/handlers/pay.py", line 88, in create_payment
sqlalchemy.exc.TimeoutError: QueuePool limit of size 10 overflow 0 reached
2026-12-18T14:06:11Z ERROR request failed status=503 path=/api/checkout
"""

CRASH_LOGS = """2026-12-10T09:14:02Z INFO starting orders-service v1.22.0
2026-12-10T09:14:03Z ERROR KeyError: 'PAYMENTS_API_URL'
  File "/app/orders/config.py", line 17, in load
2026-12-10T09:14:03Z ERROR process exited with code 1
2026-12-10T09:14:33Z WARN Back-off restarting failed container (CrashLoopBackOff)
"""

INCIDENTS = [
    {"title": "Checkout returns 503 after deploy", "severity": "sev2", "service": "checkout", "environment": "production",
     "description": "Error rate jumped to 12% four minutes after deploying checkout v3.8.0. Payments are failing.",
     "logs": POOL_LOGS},
    {"title": "Orders service stuck in CrashLoopBackOff", "severity": "sev3", "service": "orders",
     "environment": "staging", "description": "New release never became ready in staging.", "logs": CRASH_LOGS,
     "resolve": "Added the missing PAYMENTS_API_URL variable to the staging deployment and redeployed."},
    {"title": "Checkout pool timeouts during campaign", "severity": "sev2", "service": "checkout",
     "environment": "production", "description": "Marketing email drove 4x traffic; checkout returned 503.",
     "logs": POOL_LOGS.replace("v3.8.0", "v3.6.2"),
     "resolve": "Raised DB_POOL_SIZE from 10 to 30 and restarted checkout, per the database runbook."},
]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", required=True)
    args = parser.parse_args()
    nexus = Nexus(args.url, args.email, args.password)

    for path in sorted((ROOT / "sample_docs").glob("*.md")):
        result = nexus.upload(path)
        print(f"document {path.name}: {result.get('status', result.get('reason'))}")

    for spec in INCIDENTS:
        resolution = spec.pop("resolve", None)
        inc = nexus.post("/incidents", spec)
        if resolution:
            nexus.client.patch(f"/incidents/{inc['id']}", json={"status": "resolved", "resolution": resolution})
        print(f"incident {spec['title']}: {'resolved' if resolution else 'open'}")

    for _ in range(60):  # wait for background ingestion
        docs = nexus.get("/documents", limit=100)["items"]
        if all(d["status"] in ("ready", "failed") for d in docs):
            break
        time.sleep(1)
    print("ready:", sum(d["status"] == "ready" for d in docs), "of", len(docs), "documents")


if __name__ == "__main__":
    main()
