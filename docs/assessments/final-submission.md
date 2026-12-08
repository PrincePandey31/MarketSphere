# MarketSphere final submission checklist

Author: Prince Pandey | Project: MarketSphere

## Submission fields (complete locally)

- Repository: https://github.com/PrincePandey31/MarketSphere
- Submitted commit: run `git rev-parse HEAD` after the final push.
- Project URL: copy the exact HTTPS URL from `tailscale funnel status`.
- API base URL: append `/api/v1` to that URL.
- Demo video: record and paste the actual Loom or YouTube share link.
- Report: MarketSphere-Project-Report.pdf (review and update with verified evidence before submission).
- Demo access: register a synthetic customer or share a unique restricted demo account privately if required. Never share admin passwords, service keys, real customer information or backups.

## Assessment mapping (15 mandatory assessments, 100 points each)

| Assessment | Implementation / evidence | Outstanding verification or scope |
| --- | --- | --- |
| 01 Marketplace storefront and seller UI | Phase 10, frontend tests, screenshots | True streaming and persistent feedback/history incomplete; browser run needed |
| 02 Commerce backend APIs | Phases 4–7, 9, 11–12, API reference | Full request/response contracts and model integration verification |
| 03 Commerce database model | Phase 3, Prisma migrations, pgvector retrieval | Run migrations and isolation checks |
| 04 Marketplace security | Phase 4 role guards, 9 retrieval filters, 12 approvals | Verify dependency audit, cross-tenant tests and broader injection defenses |
| 05 Python pricing and feed engine | Phase 8, benchmark, catalog-v1.csv | Live import integration and throttling scenarios incomplete |
| 06 FastAPI recommendation service | Phase 9, synthetic ranking and fallback tests | Live provider calls and retrieval metrics need verification |
| 07 Inventory reservation engine | Phases 6–7, 12, isolated concurrency and approval tests | Run capstone tests |
| 08 Commerce third-party integrations | Phase 11 sandbox, Phase 12 restricted tools | Actual external payment/shipping, email, object storage and full MCP integration outstanding |
| 09 Docker marketplace environment | Phase 14 Compose and health probes | Verify all container states |
| 10 Git collaboration and reviews | Feature branches and commits | Capture actual PR/review and prompt review evidence |
| 11 Marketplace CI/CD | Phase 14 workflow and gates | Confirm successful quality/images run; deployment approval/rollback incomplete |
| 12 Commerce test suite | Phase 13, isolated tests and golden dataset | Execute full suites and browser tests; capture coverage if available |
| 13 Marketplace API documentation | Phase 14 OpenAPI, Postman and tool definitions | Review representative schemas against live API |
| 14 Marketplace deployment | Phase 15 Tailscale Funnel and monitor | Host-dependent self-hosting; evaluator approval needed for alternative to cloud/managed hosting |
| 15 Marketplace incident simulation | Phase 16 drills and runbook | Run local drills; document actual root cause, fix and regression evidence; no live failover |

This is a traceability map, not a score or certification. All assessments are mandatory; outstanding items must be resolved or explicitly disclosed to the evaluator.

## Evidence to collect before uploading

1. Record current commit, date and test environment. Save actual outputs from Phase 13 full test runner, browser suite and AI evaluation, including failures and remedies. Do not report a target count as a passing result.
2. Save GitHub Actions quality and images results, dependency audit, and PR/review history. Record unresolved failures.
3. Capture website, seller dashboard, checkout, authorized agent approval, API docs, Docker status and HTTPS readiness. Test public URL from a device outside the tailnet. Never capture passwords or authorization headers.
4. Capture capstone proof: two customers competing for one item, repeated signed payment and refund events in isolated tests, no duplicate mutation. Save actual incident and restore reports and elapsed time.
5. Remove tokens, addresses, passwords, private dumps and sensitive logs before sharing. Do not add generated evidence indiscriminately to Git. Obtain evaluator approval for self-hosting as an alternative to required cloud hosting.
6. Replace pending links and evidence fields in the report or attach actual evidence as permitted by the assessment portal. Review all limitations and be ready to explain the code.

## Short project description

MarketSphere is a multi-vendor e-commerce platform built with Next.js, Express, PostgreSQL, Redis and FastAPI. It supports seller onboarding, catalog management, inventory reservations, cart and checkout, sandbox fulfillment and AI-assisted product discovery. The project uses transaction-based integrity, role-based access control, approval-driven shopping workflows, Docker and automated quality checks. Its remote demo uses Tailscale Funnel on a local host; payment and shipping are simulated.
