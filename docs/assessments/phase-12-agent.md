# Phase 12 - Shopping agent

The shopping agent is a bounded deterministic workflow, not an autonomous LLM. Phase 9 provides the separate optional model-assisted answer capability. The agent searches live published SKUs, stores a short-lived selection checkpoint, displays an exact proposed cart quantity and requires explicit customer approval. The approval transaction locks the customer row (the same convention as checkout), rechecks price, stock and current cart quantity, updates the cart and records completion plus audit evidence together. Retrying the same approval returns the existing completed checkpoint. No orders, payments or stock reservations are created by the agent. Stock is reserved by ordinary checkout only.

Apply the new migration using `npm run db:deploy`, then `npm run db:generate` in apps/backend. Run `npm run typecheck`, `npx vitest run tests/agent.test.ts`, and the full backend and frontend test suites. Use only the local synthetic database for tests. The UI panel appears for customers on the AI assistant view. Workflow IDs can be resumed within the 15-minute window. Set MARKETSPHERE_AGENT_ENABLED=0 and restart the API to disable the agent independently of commerce.

## API

Prefix `/api/v1/agent`; bearer customer token required. POST `/workflows` {query,quantity,requestKey:UUID}; GET `/workflows/:id`; POST `/workflows/:id/select` {skuId}; POST `/workflows/:id/approve` {approve:true}; POST `/workflows/:id/cancel`. Reuse requestKey when retrying creation. A changed request with the same key is rejected. No raw search text is stored; a hash binds the key to its request. Checkpoints remain in the database; a retention job is not yet implemented.

POST `/mcp` supports a limited educational JSON-RPC subset: initialize (legacy 2025-03-26), tools/list, tools/call, ping, notifications/initialized. The allowlisted read-only tools are search_catalog and get_my_cart. No SQL, URL, shell, or write tools are exposed through MCP. This is not a certified current MCP transport or OAuth server; use only the local authenticated demo. Catalog text is returned as data, never interpreted as instructions. The state machine does not depend on a model; no prompt injection can create a write call, and unknown fields are rejected. Full model-based planning, provider evaluation and production MCP interoperability remain outstanding.

## Evidence

Run eight independent integration tests covering approval, retries, stale state, permissions, cancellation and allowlisted calls. Capture actual output and demonstrate a proposal before and after explicit approval. No tests are represented as passing until executed. The state machine uses lexical catalog matching and checks individual warehouse availability; it is not semantic search. The search scans a bounded candidate set, so results are not exhaustive.
