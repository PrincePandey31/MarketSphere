# Phase 11 - Sandbox fulfillment

This phase implements local sandbox payment initiation and signed payment/shipping events. It does not connect to a live PSP or shipping carrier. All identifiers and money are synthetic. Do not enable the sandbox in public production environments.

## Setup

Run install.ps1 with the repository root. It mounts the webhook router before the JSON body parser and the authenticated fulfillment router before the fallback. It adds a random local secret to apps/backend/.env and safe example variables. No new database migration is needed. Start Docker, regenerate Prisma if needed, then run typecheck, payment.test.ts, all tests and build from apps/backend. Stop the inventory worker during integration tests. Tests target the existing local development database, create synthetic fixtures and delete them; do not use a production database.

## API

Prefix `/api/v1/fulfillment` (JWT required):

- POST /orders/:id/payment (customer; returns a local providerRef and amountMinor)
- GET /orders/:id/payment (customer)
- POST /admin/orders/:id/shipment (administrator)
- POST /returns (customer, `{orderItemId,reason}`)
- GET /returns (customer)
- GET /admin/returns (administrator)
- PATCH /admin/returns/:id (administrator, `{status: APPROVED|REJECTED|RECEIVED}`)
- POST /admin/returns/:id/refund (administrator)
- POST /admin/settlements (administrator, `{orderId,sellerId}`)
- GET /seller/settlements (approved seller, scoped)

POST `/api/v1/webhooks/sandbox` accepts the raw JSON bytes. HMAC-SHA256 signs `timestamp + '.' + raw body` with the shared secret. Timestamp is Unix seconds; signatures expire after five minutes. Event IDs deduplicate exact payloads. Payment events require amountMinor and currency INR. Use scripts/phase11/sandbox-event.ps1 from a trusted local terminal only. The browser must never receive the secret. Duplicate or conflicting events are checked under the order row lock. Database changes, event recording and stock consumption commit together. A rejected event is rolled back and can be investigated or retried; no automatic external refund is implied.

## Decisions and limitations

One sandbox payment and shipment per order; failed payment is terminal (cancel/recheckout). Whole-line returns only within 14 days of delivery (order updatedAt), no automatic restocking. Refunds allocate order discount across lines using cumulative integer division, and never exceed the payment. Commission is calculated on allocated net revenue at capture; refund lines are excluded from settlements. Settlements are pending records only, per seller and order after the return window, not actual payouts. Zero-value line refunds and shipping charges are not supported. External provider integration, email, object storage, partial fulfillment, real reconciliation and payment UI remain outstanding. A late payment event is rejected rather than captured; real PSPs need a reconciliation and compensation process. Production secrets must be configured separately. The sandbox is disabled unless MARKETSPHERE_SANDBOX_ENABLED=1 and a secret of at least 32 characters is set.
