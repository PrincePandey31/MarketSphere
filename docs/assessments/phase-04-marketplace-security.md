# Phase 4 - Marketplace security

This phase adds password-based customer registration, login, signed access tokens and database-backed sessions. Access tokens last 10 minutes. Refresh tokens are random 256-bit values, stored only as SHA-256 digests, rotated atomically and expire seven days after login. Logout revokes the session, including access tokens. The current role, active flag and seller approval are read from PostgreSQL on every authenticated request. Public registration always creates CUSTOMER accounts. Passwords are hashed with bcrypt cost 12 and must be 12-72 UTF-8 bytes (at least 12 characters).

## Setup (from repository root)

Start Docker Compose, then run `npm run db:validate`, `npm run db:deploy`, `npm run db:generate`, `npm run db:status`, `npm run typecheck`, `npm test`, and `npm run build` from apps/backend. Do not reset the database. The installer adds AUTH_ACCESS_SECRET to local ignored environment files; configure a fresh secret in deployed environments. Keep access and refresh tokens out of logs and persistent browser storage. Use HTTPS outside localhost.

## API

Base URL: http://localhost:5010. JSON requests and Bearer access tokens. Registration accepts email, name, password; login accepts email/password; refresh accepts refreshToken. Never pass a role in public registration.

- POST /api/v1/auth/register (201)
- POST /api/v1/auth/login (200)
- POST /api/v1/auth/refresh (200; replace previous refresh token)
- GET /api/v1/auth/me (200)
- POST /api/v1/auth/logout (204)
- GET /api/v1/security/admin/summary (admin)
- GET /api/v1/security/seller/products/:id (approved owner)
- GET /api/v1/security/customer/orders/:id (customer owner)
- GET /api/v1/security/warehouse/inventory/:id (assigned warehouse operator or approved seller owner)
- GET /api/v1/security/support/orders/:id/status (support; status only, no shipping address or customer information)
- GET /api/v1/security/ai/documents/:id (authorized document metadata only)

Missing authentication returns 401; forbidden role returns 403; missing or out-of-scope resource returns 404. Invalid input returns 400. Authentication endpoints have per-IP in-memory limits for local use. Production requires a shared limiter and explicitly trusted reverse proxy configuration. Admin provisioning and warehouse assignment are currently trusted database operations, not public APIs; onboarding/management comes later.

## Security boundaries and limitations

The AI document policy denies cross-seller, expired, revoked and role-restricted data. This is an access foundation, not a complete AI retrieval or tool execution system. Future retrieval queries must enforce these conditions before passing records to a model. Prompt injection testing, tool allowlists, audit events, human approval, upload content validation, and secure checkout must be added in their respective phases. No agent executes actions in this phase. Token rotation rejects old tokens without automatic family-wide replay revocation. Rate limits are per process, not distributed. Tokens are returned in JSON for API clients; frontend token lifecycle and secure refresh storage will be designed with the dashboard. Tests use synthetic, uniquely identified fixtures in the local database and remove them afterward; use a separate test database for CI later. Do not run these tests against deployed databases. No real provider or payment is connected.
