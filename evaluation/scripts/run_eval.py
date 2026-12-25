"""Run the golden-dataset evaluation through the API and print a comparison table.

    uv run --project backend python evaluation/scripts/run_eval.py --email you@example.com --password '...'

Add --generation to also score answers with the LLM judge (uses Gemini tokens).
"""

import argparse
import json
import time
from pathlib import Path

from nexus_client import Nexus

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument("--dataset", default=str(ROOT / "datasets" / "golden.jsonl"))
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--generation", action="store_true")
    parser.add_argument("--out", help="Write the full run JSON to this file")
    args = parser.parse_args()

    items = [json.loads(line) for line in Path(args.dataset).read_text().splitlines() if line.strip()]
    nexus = Nexus(args.url, args.email, args.password)
    run = nexus.post("/evaluations/runs", {"name": f"CLI: {Path(args.dataset).name}", "items": items,
                                           "top_k": args.top_k, "evaluate_generation": args.generation})
    while run["status"] == "running":
        time.sleep(2)
        run = nexus.get(f"/evaluations/runs/{run['id']}")
    if run["status"] != "completed":
        raise SystemExit(f"Evaluation failed: {run.get('error')}")

    k = run["summary"]["k"]
    print(f"\n{len(items)} questions, k={k}\n")
    print(f"{'configuration':<16}{'precision@k':>12}{'recall@k':>10}{'hit rate':>10}{'MRR':>8}{'latency':>10}")
    for name, m in run["summary"]["configurations"].items():
        print(f"{name:<16}{m['precision_at_k']:>12.3f}{m['recall_at_k']:>10.3f}{m['hit_rate']:>10.3f}"
              f"{m['mrr']:>8.3f}{m['avg_latency_ms']:>8.0f}ms")
    if gen := run["summary"].get("generation"):
        print("\nGeneration (LLM judge):", ", ".join(f"{k}={v:.3f}" for k, v in gen.items()))
    if args.out:
        Path(args.out).write_text(json.dumps(run, indent=2))
        print(f"\nFull results written to {args.out}")


if __name__ == "__main__":
    main()
