# Phase 5 - Seller onboarding and catalog

The catalog module uses the User, Seller, Category, Product, SKU and AuditLog tables from earlier phases. No new database migration is needed. Install only after Phase 4 is merged, migrated and passing its build.

## Setup

From the repository root, run the downloaded install.ps1 with -Root pointing to the repository. The installer mounts the catalog router before the application's fallback handler. Start Docker Compose and run db:status and db:generate in apps/backend. Run npm run typecheck, npm test and npm run build. Run npm run dev in apps/backend to start the API.

## Local admin account

In apps/backend set DEMO_ADMIN_PASSWORD to a unique local-only password (at least 12 characters, at most 72 UTF-8 bytes) and run `npx tsx scripts/seed-admin.ts`. Remove the environment variable afterwards. The script creates admin@marketsphere.test only in the local development database. It never promotes or resets an existing account. Do not deploy this demo account or use the password elsewhere.

## Routes

All paths below are relative to /api/v1/catalog. Protected requests use Authorization: Bearer <access token> from the existing auth API. Responses use success/data or success/error.

| Method | Path | Access |
| --- | --- | --- |
| GET | /categories | Public |
| GET | /products?q=shirt&page=1&limit=20 | Public |
| GET | /products/:id | Public |
| POST | /seller/applications | Customer |
| GET | /seller/application | Customer or seller |
| GET | /admin/applications | Admin |
| POST | /admin/applications/:id/approve | Admin |
| POST | /admin/categories | Admin |
| GET | /seller/products | Approved seller |
| POST | /seller/products | Approved seller |
| PATCH | /seller/products/:id | Owning approved seller |
| POST | /seller/products/:id/skus | Owning approved seller |
| PATCH | /seller/products/:id/skus/:skuId | Owning approved seller |

Application body: {"storeName":"Demo Store","slug":"demo-store"}.
Category body: {"name":"Clothing","slug":"clothing"}.
Product body: {"name":"Cotton T-shirt","slug":"cotton-tshirt","categoryId":"<category UUID>","description":"Regular fit cotton tee"}.
SKU body: {"code":"TEE-BLU-M","priceMinor":49900,"attributes":{"color":"Blue","size":"M"}}. Price is INR in paise. Publish via product PATCH with {"active":true}; unpublish with false. SKU PATCH can change code, attributes, priceMinor or active.

## Decisions

Seller applications begin pending. Only administrators can approve them, and approval changes the customer account role in the same transaction. Repeated approvals return 409. The existing authentication middleware reloads roles from the database, so the access token does not encode a stale role. This is a single-role account model; an approved seller is no longer a customer under the existing role guards. Use separate demo accounts for shopping and selling.

Seller writes lock the seller row and check approval and ownership. Product and SKU writes include an audit event in their transaction. Product creation is draft-only; publishing requires an active SKU. Public listings omit inactive products, sellers that are not approved or whose user is inactive, and products with no active SKU. Deactivating all SKUs hides a product. Reactivating a SKU on an already published product makes it visible again. Catalog visibility is not stock availability; the reservation engine will enforce available inventory.

Products and variants are deactivated rather than deleted so future order history can reference them. Search uses bounded case-insensitive name/description matching and offset pagination, with optional categoryId. Search relevance and indexing performance have not been benchmarked. Attribute values are strings. File uploads, inventory mutations, shopping cart, checkout, rejection/suspension admin workflows, reviews, AI orchestration and UI are later work. Rate limiting is in-process for local development. Public product details are not authorization to purchase.

## Tests

The catalog suite creates uniquely named synthetic fixtures in the local development database and removes its own records afterwards. It covers unauthenticated access, application duplicates, approval authorization and concurrency, draft products, cross-seller writes, publication requirements, invalid prices, duplicate SKU codes, search visibility, SKU deactivation and invalid pagination. Run `npx vitest run tests/catalog.test.ts` from apps/backend. Tests are sequential within this suite. Do not run against production data. Capture actual test output for assessment evidence; the package does not include a claimed passing test run.
