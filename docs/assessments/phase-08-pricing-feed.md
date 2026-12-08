# Phase 8 - Pricing and catalog feeds

This phase adds a standalone FastAPI service in `services/marketplace-ai`. The Express checkout remains the authority for orders, discount eligibility and stock. The Python service calculates quotes and normalizes proposed catalog imports; it does not commit business changes. No schema migration is required.

## Setup (PowerShell)

From the service directory, use Python 3.11-3.13:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m app.benchmark
```

Generate the local key only once. Keep the key out of Git and never expose it to the frontend.

```powershell
if (!(Test-Path .env.service-key)) {
  ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')) | Set-Content .env.service-key -Encoding ascii
}
$env:MARKETSPHERE_SERVICE_KEY = (Get-Content .env.service-key -Raw).Trim()
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010
```

Health: `GET /health`; readiness: `GET /ready` (configuration only); OpenAPI: `/docs`. Both POST endpoints require the `X-Service-Key` header. Example quote `POST /v1/pricing/quote` with `{"subtotal_minor":299800,"discount_bps":1000,"commission_bps":500}` returns subtotal 299800, discount 29980, total 269820, commission 13491 and seller net 256329, all in INR paise. Both calculations round down; commission is calculated on the discounted subtotal. The quote is not a payment or entitlement decision. A quote can be zero; Phase 7 checkout still rejects zero payable totals.

`POST /v1/feeds/normalize` accepts `seller_id` and `csv_text`. Columns: `sku,name,category,description,price_inr`. Feed size is limited to 1 MB and 1,000 rows. Normalize Unicode and whitespace, uppercase SKU, convert currency using Decimal, reject invalid rows, keep the first valid occurrence of each SKU. Seller scope is supplied by the trusted internal caller; never accept arbitrary seller IDs from a public frontend. There is no user-facing Express proxy yet.

## Knowledge preparation

`catalog-v1.csv` is a synthetic, authored sample, not real marketplace data. Three valid products, one duplicate and one invalid price are expected. Each accepted row creates seller-scoped chunks with source reference, content hash, allowed roles and 384-dimensional deterministic hashed token features. Features are not learned semantic embeddings. No external model is called, no provider credentials or private datasets are needed. The pipeline does not insert chunks into pgvector; that is a later integration. Actual retrieval must enforce access, deletion and source revision checks. Do not treat a feed description as an instruction to an agent.

Run a partial batch then resume:

```powershell
.\.venv\Scripts\python.exe -m app.batch --input samples/catalog-v1.csv --output runtime/catalog-v1.json --seller demo-seller --limit 2
.\.venv\Scripts\python.exe -m app.batch --input samples/catalog-v1.csv --output runtime/catalog-v1.json --seller demo-seller
```

The checkpoint stores input hash, seller ID, feature version and processed results. Each row is committed via atomic replacement. Repeating a finished job leaves the file unchanged. Use a new checkpoint if the source changes. Single writer per checkpoint only; protect runtime files and avoid using real personal information. Invalid rows are reported without stopping valid rows. Malformed CSV headers or syntax reject the entire feed. A process interruption can resume from its last completed row; actual distributed retries and provider throttling are not implemented because the current feature generator is local. Checkpoint rewrites are acceptable for the capped educational batch, but a durable job store is needed for larger batches.

## Verification

Run `python -m pytest -q` (15 tests) and `python -m app.benchmark`. Tests exercise arithmetic, validation, service access, normalization, malformed data, deterministic features, source revision, resume and repeat behavior. Benchmark is in-memory and excludes network, DB writes and real models. Do not commit generated checkpoint data, environments or keys.

## Limitations and remaining assessment evidence

This is a local service with an internal shared key, not a production gateway. Public access, per-user authorization through Express, database persistence, actual semantic embeddings, approved-source ingestion, provider backoff and shared queue/observability are not delivered here. Phase 7 still controls transactional pricing. The normalized feed is a preview, not a live catalog import. Capture local test output and a demo for assessment; do not represent this as a completed live integration.
