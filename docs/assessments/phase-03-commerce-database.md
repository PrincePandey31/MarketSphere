# Phase 3 - Commerce database

This phase extends the Phase 2 Prisma schema without replacing SystemConfig or earlier migrations. PostgreSQL owns commerce records; Redis is not authoritative for inventory or payments.

## Setup

Start Docker Compose in the repository root. Stop the API before generating Prisma Client. Run `scripts/phase3/migrate.ps1` from PowerShell after installing the files. Do not reset an existing database if migration drift is reported.

From apps/backend run `npm run db:status`, `npm test`, `npm run typecheck`, and `npm run build`. The database tests use the local database on port 5443, synthetic records and a transaction rolled back after each test. They do not test real concurrent checkout yet.

## Design

- Integer paise amounts and INR by default; signed 32-bit amounts limit a single stored amount to 2,147,483,647 paise. Multi-currency calculations and higher limits are not implemented.
- Seller ownership is carried by composite foreign keys across products, SKUs, inventory, warehouses and order items. Seller/warehouse membership and all API role checks will be implemented in later phases.
- Stock constraints enforce 0 <= reserved <= onHand. Actual atomic reservation, expiry, stock movement consistency and concurrent checkout must be implemented in Phase 6.
- Orders keep product and price snapshots. Idempotency keys and provider event identifiers have uniqueness constraints; full transactional webhook processing, refunds, settlement accounting and discount usage controls remain future work.
- Knowledge documents carry role and seller scope, revocation and retention metadata. Chunks use nullable 384-dimensional pgvector embeddings with version metadata and a cosine HNSW index. Embedding provider, ingestion, retrieval, authorization filters, revocation enforcement, and reindexing are not implemented in this phase. Never expose direct database retrieval to users.
- Cross-row invariants (reservation SKU versus order item, refund/payment/return matching, cumulative refund and return limits, commission seller matching, order totals versus line items) need transactional service validation in later phases. No real payments or private data are used.

## Evidence

Keep the generated migration, schema, test files and captured real test output. No successful test run is asserted until verified locally. This phase is a schema foundation, not a complete marketplace or complete AI retrieval assessment.
