# Phase 10 - Storefront and management console

MarketSphere now has a Next.js App Router frontend using React, TypeScript, Tailwind CSS, TanStack Query and Zod. It uses the actual REST API from earlier phases rather than fabricated products. The browser calls Express at `NEXT_PUBLIC_API_URL`; no internal Python key is sent to the browser.

## Setup (Windows PowerShell)

Stop existing development processes before installation. From the extracted package run `install.ps1 -Root "$HOME\MarketSphere"`. The installer refuses to overwrite differing frontend files and leaves backend code and migrations alone. From the project root run `npm install`. The root workspaces must include `apps/*`. Check `apps/frontend/.env.local` (default `NEXT_PUBLIC_API_URL=http://localhost:5010/api/v1`). Start PostgreSQL/Redis, Express and the inventory worker as documented in prior phases. Start Python with the same internal key as Express to enable AI. Start frontend with `npm run dev -w @marketsphere/frontend` and visit http://localhost:3010. Keep the backend FRONTEND_URL set to http://localhost:3010 and use localhost in the browser. Node 22 LTS is recommended; Python 3.12 for the AI service.

## Features and demonstration

- Guest catalog, search, category filtering, pagination and product details with variant selection.
- Customer registration/login, cart quantity updates and deletion, server-validated checkout, order history, cancellation and shipment tracking when records exist.
- Customer seller application, administrator approval, category and promotion creation, seller draft products, variants, publication, indexing, warehouses and stock adjustments.
- Warehouse operator inventory and support agent order-status lookup via existing scoped endpoints.
- AI assistant with pending/error state, cancel request, source references, session conversation history, local feedback and query editing. Product browsing and checkout do not depend on AI availability.

Use the existing synthetic demo accounts. If no products exist, sign in as admin to create a category, approve a seller application, then sign in as seller to create a product, SKU, publish, create a warehouse and inventory and add stock. Index a published product for AI search. Sign in as customer, choose SKU, add to cart, provide synthetic Indian shipping details and checkout. No real payment is collected. Refresh or cancel an unpaid order before its reservation expires. Verify a customer cannot use admin APIs. Log out between roles. UI gating is not a substitute for backend authorization.

## Verification

From root: `npm run typecheck -w @marketsphere/frontend`, `npm run test -w @marketsphere/frontend`, `npm run build -w @marketsphere/frontend`. Six component/helper/API-contract tests are included; they mock fetch and do not prove full integration. Run backend tests separately and capture actual output. Test the five role journeys manually, including API offline, invalid postal code, unavailable SKU, duplicate checkout and AI cancellation. Capture screenshots only after executing the app. Browser end-to-end automation is deferred to Phase 13.

## Design and limits

The frontend retains access and refresh tokens in memory, not localStorage; page reload signs the user out of the UI. Renew session rotates refresh tokens and fetches current permissions. Logout attempts server revocation, then clears local private cache. If revocation fails, server-side expiry still applies. Idempotency keys are retained for matching checkout/stock requests in the current UI session, not across reload. AI feedback/history are local, not persisted; cancellation aborts the browser request, not necessarily server/provider computation. Responses are progressive loading states, not token streaming. Product art is a category placeholder because no upload API exists yet. Management views show up to 100 records; catalog is paginated. Current phase does not implement payments, refunds, real shipment integrations, or agent tools. Dependency versions use compatible ranges; commit the generated root lockfile after installation. The package was checked for TypeScript syntax and ZIP integrity, not compiled or browser-tested here because npm dependency installation was unavailable.
