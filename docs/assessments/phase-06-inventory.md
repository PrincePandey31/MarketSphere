# Phase 6 - Inventory and reservations

This phase extends the Phase 3 schema and Phase 4/5 APIs. No schema migration or new dependency is needed. All stock quantities are integers. The available quantity is onHand minus reserved.

## Setup

Stop the API and expiry worker before installing or running tests. From the project root, start infrastructure with `docker compose up -d --wait`. Install using `install.ps1 -Root "$HOME\MarketSphere"`. From `apps/backend`, run `npm run db:status`, `npm run db:generate`, `npm run typecheck`, `npx vitest run tests/inventory.test.ts`, `npm test`, `npm run build`. Tests insert uniquely identified synthetic fixtures into the local development database and delete them afterwards. Do not use a production database. If interrupted, inspect leftover fixtures before deleting anything. The integration tests intentionally create pending orders directly with Prisma because the checkout API comes in Phase 7.

Run `npm run dev` and in a separate backend terminal `npm run dev:inventory-worker`. The worker scans expired reservations every 10 seconds, retries on subsequent polls and stops on SIGINT/SIGTERM. It uses PostgreSQL as the source of truth, rather than a Redis lock. `npm run start:inventory-worker` runs the compiled worker. Worker containerization and production scheduling are future phases.

## API

Prefix `/api/v1/inventory`. All routes require a bearer access token.

| Method | Path | Body | Role |
| --- | --- | --- | --- |
| POST | /warehouses | name, code | SELLER |
| GET | /warehouses | page, limit (query) | SELLER |
| POST | /warehouses/:id/operators | userId | ADMIN |
| POST | /items | skuId, warehouseId | SELLER |
| GET | /items | page, limit (query) | SELLER, WAREHOUSE_OPERATOR |
| POST | /items/:id/adjust | delta, idempotencyKey | SELLER, assigned WAREHOUSE_OPERATOR |
| GET | /items/:id/movements | page, limit (query) | SELLER, assigned WAREHOUSE_OPERATOR |
| POST | /orders/:id/reserve | none | order-owning CUSTOMER |
| POST | /orders/:id/cancel | none | order-owning CUSTOMER |

Seller creates a warehouse and a zero-stock inventory for an owned SKU. Adjustments must be nonzero and cannot reduce onHand below reserved. Repeat an adjustment with the same key and payload to obtain its previous movement. Reusing the key with another payload fails. Warehouse operators must be assigned by an administrator. Provision operator accounts through controlled administrative setup; public registration cannot set roles.

## Concurrency and transaction boundaries

Reserve the entire pending order atomically. The order row is locked first. Conditional UPDATE of each inventory row checks available stock inside PostgreSQL. A failed allocation throws and rolls back all changes. The existing reservation rows make repeated requests safe without extending their lifetime. Reservation, movement and inventory update share the transaction. Order items are visited in SKU order and warehouse inventory IDs in sorted order. One warehouse must have sufficient stock for each order line; splitting an individual line across warehouses is not implemented. Inventory row locks and existing check constraints enforce quantity bounds. Concurrent cancellation or expiry serializes on the order row, releases all active reservations, and changes the order to CANCELLED. An expired order cannot renew its reservations. Release does not reduce onHand. Consumption reduces both onHand and reserved.

`reserveInTransaction(tx, customerId, orderId)` is the Phase 7 checkout boundary: create the order and snapshot prices, then reserve in the same transaction. Do not accept client-supplied prices or order ownership. `consumePaidOrder(tx, orderId)` is an internal boundary for the later payment integration. The payment handler must acquire the order row lock BEFORE recording a verified payment, then call consumePaidOrder within that same transaction; if reservations are expired, roll back and reconcile/refund externally as appropriate. This phase has no payment provider or public paid-order endpoint. A succeeded payment in a pending order is deliberately not auto-cancelled, and requires reconciliation. Discount counters, late payments, provider events and real checkout are future phases.

## Tests and evidence

Ten integration tests cover warehouse creation, seller isolation, operator scope, idempotency, multi-line rollback, concurrent last-item reservation, invalid adjustments and ownership, cancellation, expiry, and internal consumption with a synthetic payment. Capture the actual test output for the assessment. Do not report a pass without running it. The source package was syntax-checked only; the full local Prisma build and database integration tests must be run by the learner.
