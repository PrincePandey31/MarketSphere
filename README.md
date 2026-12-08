# MarketSphere

MarketSphere is a multi-vendor commerce, inventory and order management platform built for a technical hands-on assessment. The goal is to support customer shopping and seller operations while protecting inventory, payments and tenant boundaries. It also includes an AI product discovery service and an approval-based shopping agent.

Repository: https://github.com/PrincePandey31/MarketSphere

## What the project includes

- Customer storefront, search, SKU selection, cart, checkout and order history.
- Seller onboarding, product publishing, warehouse inventory and stock movements.
- Administrator and support views with server-side role and resource checks.
- Transactional reservation, local sandbox payments, signed events, returns, refunds, commissions and settlement records.
- Python pricing, CSV normalization, deduplication, checkpoints and 384-dimensional hashed text features.
- Personalized recommendations, cold-start ranking, pgvector search, grounded answers and optional OpenAI-compatible source selection.
- Shopping agent with persistent workflow state, cart proposal approval, expiry and replay protection; restricted JSON-RPC tool adapter.
- Docker, GitHub Actions, API reference, Postman, monitoring and isolated recovery drills.

## Architecture

```mermaid
flowchart LR
    B[Browser] --> G[Nginx gateway]
    G --> F[Next.js]
    G --> A[Express API]
    A --> P[(PostgreSQL + pgvector)]
    A --> R[(Redis)]
    A --> S[FastAPI]
    S -. optional .-> M[Model provider]
    W[Inventory worker] --> P
    W --> R
    J[Prisma migration job] --> P
```

Express owns business transactions and authorization. PostgreSQL is the system of record. FastAPI handles processing and ranking, not authoritative order writes. Monetary values are integer paise; percentages use basis points. The worker handles reservation expiration. Public traffic enters through one gateway; the database and cache are not publicly exposed.

### Selected database relationships

```mermaid
erDiagram
    USER ||--o{ ORDER : places
    USER ||--o| CART : owns
    USER ||--o| SELLER : owns
    SELLER ||--o{ PRODUCT : lists
    CATEGORY ||--o{ PRODUCT : groups
    PRODUCT ||--o{ SKU : contains
    SELLER ||--o{ WAREHOUSE : manages
    SKU ||--o{ INVENTORY : stocked_as
    WAREHOUSE ||--o{ INVENTORY : holds
    CART ||--o{ CART_ITEM : contains
    SKU ||--o{ CART_ITEM : selected_as
    ORDER ||--o{ ORDER_ITEM : contains
    SKU ||--o{ ORDER_ITEM : purchased_as
    INVENTORY ||--o{ RESERVATION : reserves
    ORDER_ITEM ||--o{ RESERVATION : allocates
    ORDER ||--o{ PAYMENT : has
    ORDER ||--o{ SHIPMENT : has
    ORDER_ITEM ||--o{ RETURN_REQUEST : returned_as
    RETURN_REQUEST ||--o{ REFUND : links
    PAYMENT ||--o{ REFUND : funds
    SELLER ||--o{ COMMISSION : earns
    ORDER_ITEM ||--o{ COMMISSION : generates
    SELLER ||--o{ SETTLEMENT : receives
    KNOWLEDGE_DOCUMENT ||--o{ KNOWLEDGE_CHUNK : contains
```

This is a logical subset, not an exhaustive physical ERD. See `apps/backend/prisma/schema.prisma` and migrations for exact constraints and cardinalities.

## Technology

Next.js App Router, React, TypeScript, Tailwind CSS, TanStack Query, Zod; Node.js 22, Express, Prisma 7 with PostgreSQL adapter; PostgreSQL 16, pgvector, Redis; Python 3.12, FastAPI, Pydantic, pytest; Vitest, Playwright, Docker Compose, Nginx, GitHub Actions and Tailscale.

## Getting started on Windows

Install Git, Node.js 22, Python 3.12, Docker Desktop and VS Code. Tailscale is optional for remote demonstration. Clone the repository:

```powershell
git clone https://github.com/PrincePandey31/MarketSphere.git
cd MarketSphere
npm ci
```

For development, configure the root and backend environment files using the repository examples. Set DATABASE_URL (development PostgreSQL on 5443), REDIS_URL (6383), AUTH_ACCESS_SECRET, FRONTEND_URL (http://localhost:3010), and a shared MARKETSPHERE_SERVICE_KEY. Never commit actual secrets. Set the frontend NEXT_PUBLIC_API_URL to http://localhost:5010/api/v1. Set MARKETSPHERE_AI_URL to http://127.0.0.1:8010. Keep external model calls disabled unless approved.

```powershell
docker compose up -d --wait
cd apps/backend
npm run db:validate
npm run db:deploy
npm run db:generate
npm run db:status
```

For local admin setup only, set `DEMO_ADMIN_PASSWORD` to a new unique password (at least 12 characters and at most 72 UTF-8 bytes), run `npx tsx scripts/seed-admin.ts` from apps/backend, then remove the variable. This script does not reset existing accounts. Register synthetic customer and seller accounts separately; approve the seller through the admin workflow, create a category, product and active SKU, publish the product, and create warehouse stock. Do not reuse public demo credentials.

In a separate terminal:

```powershell
cd services/marketplace-ai
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
# Set MARKETSPHERE_SERVICE_KEY to the same private value used by Express.
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010
```

Start `npm run dev` in apps/backend and apps/frontend in separate terminals, plus `npm run dev:inventory-worker` in apps/backend. Open http://localhost:3010. The development API is http://localhost:5010/api/v1 and the Python reference is http://localhost:8010/docs.

## Docker deployment

Use the Phase 14 deployment configuration. If `deploy/.env` is not already present, copy `deploy/.env.example` and replace all placeholders with unique random secrets. The deployment database is separate from development. Do not delete volumes.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase14\up.ps1
node scripts/phase14/probe.mjs
```

Open http://localhost:8090, `/ready` and `/api-docs`. To expose a synthetic demo publicly, first ensure the audit and tests pass, remove shared passwords, check Tailscale status, and obtain evaluator approval for self-hosting. Run the Phase 15 configuration script and then enable Funnel:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase15\configure.ps1
tailscale funnel --bg --https=443 8090
tailscale funnel status
```

Use the actual HTTPS hostname printed by Funnel. For private access use Tailscale Serve instead, not both on the same port. The Windows host, Docker and Tailscale must remain online. Phase 15 disables sandbox payments and external model requests; public checkout cannot complete payment. No real customer data should be exposed.

## API reference

`docs/api/openapi.json`, `docs/api/MarketSphere.postman_collection.json`, `docs/api/agent-tools.json`. The base URL is `/api/v1` on the Express server. Typical route groups: `/auth`, `/catalog`, `/inventory`, `/commerce`, `/discovery`, `/fulfillment`, `/agent`. Protected routes require a bearer token and server-side resource authorization. The documentation contains representative schemas; check actual route validators for exact request fields.

## Tests and evidence

From the repository root, with Docker running and development servers stopped:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase13\test-all.ps1
py -3.12 scripts/phase14/check-contracts.py
npm audit --audit-level=high
node --test scripts/phase15/monitor.test.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase16\incident-drill.ps1 -SkipBuild
```

Browser smoke tests run separately against a running development frontend and API: install `@playwright/test` as a dev dependency if absent, install Chromium with `npx playwright install chromium`, then run `npx playwright test --config playwright.config.mjs` from apps/frontend. For the public deployment, run `node scripts/phase15/monitor.mjs $url` with the actual HTTPS URL. Review the generated evidence in `docs/evidence` and GitHub Actions. Report actual results for the submitted commit rather than expected totals. The Phase 16 optional database backup stays outside Git and must not be shared.

## Important design decisions and limitations

The reservation engine and order locks are designed to prevent overselling and duplicate events. Verify this with isolated tests before claiming the capstone passed. Payments and shipping are local simulations, not real gateway integrations; public sandbox callbacks are disabled. Email and object storage integrations, real payouts, partial fulfillment and full review/dispute workflows are incomplete. AI uses lexical hashed features, not semantic model embeddings; the fallback is deterministic and optional model calls need credentials and live verification. The agent is a bounded state machine, not autonomous LLM planning; the MCP-style adapter is a limited JSON-RPC subset. Assistant history/feedback is session-local and true token streaming is not implemented. API schemas and browser coverage are partial. Self-hosting through Tailscale is not an independent cloud VM or managed host. Production failover, scheduled backups and full rollback automation are not implemented. No production readiness or security certification is claimed.

See `docs/assessments/final-submission.md` for the assessment map and evidence checklist, and `docs/runbooks/incident-response.md` for recovery procedures.
