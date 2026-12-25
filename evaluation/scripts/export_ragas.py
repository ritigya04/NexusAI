"""Export question / retrieved contexts / answer / reference rows for RAGAS.

    uv run --project backend python evaluation/scripts/export_ragas.py --email ... --password ... --out ragas.jsonl

Each row uses RAGAS's single-turn field names (user_input, retrieved_contexts, response, reference), so it can be
loaded with `EvaluationDataset.from_list(...)`. RAGAS is not a NexusAI dependency (it pulls in LangChain and an
LLM provider of its own); install it in a separate environment and follow docs/RAG_PIPELINE.md, section
"Running RAGAS". The built-in evaluation endpoint covers retrieval metrics without it.
"""

import argparse
import json
from pathlib import Path

from nexus_client import Nexus

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument("--dataset", default=str(ROOT / "datasets" / "golden.jsonl"))
    parser.add_argument("--out", default="ragas_dataset.jsonl")
    args = parser.parse_args()

    nexus = Nexus(args.url, args.email, args.password)
    rows = []
    for line in Path(args.dataset).read_text().splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        result = nexus.chat(item["question"])
        rows.append({"user_input": item["question"], "retrieved_contexts": [s["snippet"] for s in result["sources"]],
                     "response": result["answer"], "reference": item.get("reference_answer", "")})
        print(f"answered: {item['question'][:70]}")
    Path(args.out).write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    print(f"\nWrote {len(rows)} rows to {args.out}")


if __name__ == "__main__":
    main()
