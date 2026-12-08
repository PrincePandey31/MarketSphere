import argparse
import json
import os
import time
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from .main import app
from .discovery import requests


def evaluate(dataset: Path):
    data = json.loads(dataset.read_text(encoding="utf-8"))
    key = "evaluation-fixture-key-" + "x" * 32
    records = []
    with patch.dict(os.environ, {"MARKETSPHERE_SERVICE_KEY": key, "MARKETSPHERE_MODEL_ENABLED": "0"}):
        requests.clear()
        try:
            with TestClient(app) as client:
                for case in data["cases"]:
                    started = time.perf_counter()
                    response = client.post("/v1/discovery/answer", headers={"X-Service-Key": key},
                                           json={"query": case["query"], "evidence": case["evidence"]})
                    elapsed = round((time.perf_counter() - started) * 1000, 2)
                    result = response.json()
                    refs = [s["source_ref"] for s in result.get("sources", [])]
                    expected = case["expected_refs"]
                    exact = refs == expected
                    source_map = {s["source_ref"]: s for s in case["evidence"]}
                    grounded = all(source_map.get(s["source_ref"]) == s for s in result.get("sources", []))
                    valid = response.status_code == 200 and result.get("mode") == "deterministic_fallback" and result.get("tokens") == 0
                    text_ok = case["expected_text"] in result.get("answer", "")
                    records.append({"id": case["id"], "passed": exact and grounded and valid and text_ok,
                                    "source_match": exact, "grounded": grounded, "contract_valid": valid,
                                    "expected_text_present": text_ok, "latency_ms": elapsed, "tokens": result.get("tokens")})
        finally:
            requests.clear()
    passed = sum(row["passed"] for row in records)
    return {"dataset": data["version"], "mode": "deterministic_fallback", "passed": passed,
            "total": len(records), "pass_rate": passed / len(records), "required_pass_rate": 1.0,
            "provider_calls": 0, "cases": records}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, default=Path(__file__).resolve().parents[1] / "samples/golden-v1.json")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = evaluate(args.dataset)
    text = json.dumps(report, indent=2)
    print(text)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text + "\n", encoding="utf-8")
    return 0 if report["pass_rate"] >= report["required_pass_rate"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
