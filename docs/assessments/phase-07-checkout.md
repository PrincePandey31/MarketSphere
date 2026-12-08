# Phase 7 - Cart and checkout

The customer cart stores SKU IDs and quantities. Prices and discounts are calculated on the server. Checkout locks the customer row to serialize cart changes and retries, then creates an order with price snapshots, locks and updates any discount usage, reserves inventory through the Phase 6 engine, clears the cart and writes an audit event in the same PostgreSQL transaction. Any failure rolls back all writes. A repeated checkout key returns the original order if the address and discount match, even when the cart has subsequently changed. A new intended checkout needs a new key.

## Setup

Install after Phase 6. Start Docker infrastructure, then in apps/backend run `npm run db:status`, `npm run db:generate`, `npm run typecheck`, `npx vitest run tests/checkout.test.ts`, `npm test`, `npm run build`. Tests create separate synthetic fixtures per test and target the local development database only. Stop the API and expiry worker during tests. No additional migration is needed. Run API with `npm run dev` and the expiry worker in another terminal with `npm run dev:inventory-worker`.

## API

All routes under `/api/v1/commerce` require a valid bearer token. Customer routes: GET /cart, PUT /cart/items/:skuId (quantity 1-100), DELETE /cart/items/:skuId, DELETE /cart, POST /checkout, GET /orders?page=1&limit=20, GET /orders/:id, POST /orders/:id/cancel. Admin route: POST /admin/discounts with code, percentBps (1-9999), startsAt and endsAt (ISO UTC), optional maxUses.

Example checkout body:

```json
{"idempotencyKey":"example-checkout-001","shippingAddress":{"name":"Demo Customer","line1":"123 Demo Street","city":"Indore","state":"Madhya Pradesh","postalCode":"452001","country":"IN"},"discountCode":"SAVE10"}
```

Omit discountCode for a normal order. The initial response is 201, replay 200; stock or discount conflicts return 409. Order reads are customer-scoped. Cancellation releases reserved stock through the existing engine.

## Limits and decisions

INR only; amounts in paise, capped at signed 32-bit database integer range. Discounts round down to whole paise, apply to merchandise only, and consume quota on successful reservation, including orders later cancelled or expired (no quota restoration yet). Shipping charge is zero for this educational phase; actual shipping rates, tax, payment initiation, zero-total orders, refund and fulfillment processing are not implemented. Checkout never marks an order paid. Stock is reserved for 15 minutes; run the worker for expiration. No cart price guarantee before checkout. Public product search is provided by Phase 5. Test results must be captured locally; package syntax inspection is not integration-test evidence.
