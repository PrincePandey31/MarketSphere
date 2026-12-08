# Phase 9 - Recommendations and retrieval

This phase extends the existing marketplace rather than adding a second database. Express authenticates users, chooses authorized candidates, indexes products and retrieves scoped pgvector chunks. Python ranks products using category affinity (purchase weight 3, view weight 1), review counts as a popularity proxy, and deterministic IDs for ties. The live Express route uses only the authenticated customer's paid or fulfilled order history. The Python tests use synthetic views and purchases.

## Setup

Requires completed Phase 3-8, Python 3.12 virtual environment, Node, PostgreSQL with pgvector, Redis and the Phase 8 service key. No additional Python package or database migration is required. Run the installer from PowerShell. Start both services with the same `MARKETSPHERE_SERVICE_KEY` in their process environments. The Express URL defaults to `http://127.0.0.1:8010`. Keep Python bound to loopback for local development.

## Endpoints

Express (JWT required): POST `/api/v1/discovery/index/:productId` (admin indexes published products; approved seller indexes their own private products), POST `/api/v1/discovery/search` and `/answer` (`{"query":"wireless headphones","limit":5}`), GET `/api/v1/discovery/recommendations` (customer). Index explicitly again after product changes. Stale, revoked, expired and unpublished indexed public documents are excluded. Revoked or expired documents cannot be reactivated by reindexing. No public upload or arbitrary document ingestion API is provided.

Python (internal service key required): POST `/v1/discovery/embed`, `/recommend`, `/answer`. The default answer is a source excerpt, not a verified independent claim. Optional model configuration: `MARKETSPHERE_MODEL_ENABLED=1`, `MARKETSPHERE_MODEL_URL` (OpenAI-compatible base URL ending in `/v1`), `MARKETSPHERE_MODEL_NAME`, `MARKETSPHERE_MODEL_KEY`. Only enable with an approved provider; public evidence and the user's query are transmitted. Never include secrets or sensitive personal information in queries. Private evidence is not sent to external models. The model selects source indices rather than composing unsupported facts. Output is schema-checked, retries are bounded, provider failure uses deterministic fallback. Prompt version and metadata are logged without prompt text. Process-local rate limits are not distributed.

## Tests

Python: `python -m pytest -q` (15 Phase 8 + 13 Phase 9 tests). Backend: `npm run typecheck`, `npx vitest run tests/discovery.test.ts`, `npm test`, `npm run build`. The database test creates and cleans synthetic records. Stop workers before tests. Use a dedicated test database for production-like testing.

## Limitations

Hash-token features are lexical, not semantic embeddings. Ranking considers at most 200 recent published products and 100 paid-order line items. Review count is only a popularity proxy; no live browsing event store yet. Public reindexing is explicit, not automated. Provider calls were tested using HTTP fixtures, not live credentials. The normal catalog and checkout do not depend on this feature. Full database integration and TypeScript compilation need local verification. Agent execution, streaming, robust distributed rate limits and full evaluation are future work.
