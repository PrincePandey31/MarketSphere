import argparse
import hashlib
import json
import os
from pathlib import Path
from .feed import FeedInput, FEATURE_VERSION, MAX_BYTES, read_rows, process_row, summarize


def run(source: Path, output: Path, seller_id: str, limit: int | None = None) -> dict:
    if source.resolve() == output.resolve():
        raise ValueError("Input and checkpoint must be different files")
    if source.stat().st_size > MAX_BYTES:
        raise ValueError("Feed exceeds byte limit")
    raw = source.read_bytes()
    data = FeedInput(seller_id=seller_id, csv_text=raw.decode("utf-8-sig"))
    identity = {"sha256": hashlib.sha256(raw).hexdigest(), "seller_id": seller_id, "feature_version": FEATURE_VERSION}
    rows = read_rows(data.csv_text)
    output.parent.mkdir(parents=True, exist_ok=True)
    state = json.loads(output.read_text(encoding="utf-8")) if output.exists() else {"identity": identity, "results": []}
    if state["identity"] != identity:
        raise ValueError("Checkpoint belongs to a different feed, seller or version")
    results = state["results"]
    if len(results) > len(rows) or any(r["row"] != i for i, r in enumerate(results, 1)):
        raise ValueError("Invalid checkpoint sequence")
    seen = {r["product"]["sku"] for r in results if r["status"] == "accepted"}
    end = len(rows) if limit is None else min(len(rows), len(results) + limit)
    for index in range(len(results), end):
        results.append(process_row(rows[index], index + 1, seller_id, seen))
        temp = output.with_suffix(output.suffix + ".tmp")
        with temp.open("w", encoding="utf-8") as file:
            json.dump(state, file, ensure_ascii=False, separators=(",", ":"))
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, output)
    stats = summarize(results)
    return {"processed": len(results), "total": len(rows), "complete": len(results) == len(rows), **{k: stats[k] for k in ("accepted", "duplicates", "rejected")}}


def main():
    parser = argparse.ArgumentParser(description="Prepare a synthetic catalog feed with a resumable checkpoint")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--seller", required=True)
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("limit must be positive")
    try:
        print(json.dumps(run(args.input, args.output, args.seller, args.limit)))
    except (ValueError, OSError, KeyError) as exc:
        parser.exit(1, f"Batch failed: {exc}\n")


if __name__ == "__main__":
    main()
