# Phase 13 - Testing and quality gates

This phase adds a repeatable quality gate without modifying the commerce business logic or database migrations. The Windows PowerShell runner creates temporary PostgreSQL/pgvector and Redis containers on localhost ports 55443 and 56383, respectively. It applies all committed migrations, generates Prisma Client, checks types, runs existing integration/unit tests, builds the backend/frontend, and runs Python tests and a deterministic evaluation. It removes only its own uniquely named containers and restores its process environment. It never copies the development database. Docker must be running, the Phase 8 Python 3.12 environment and Node dependencies must already exist, and the backend `.env` must contain valid local configuration. Stop development servers before building/generating to avoid Windows file locks. Existing development containers can remain up. Never run with production credentials.

The installer modifies seven existing database-test guards to accept port 55443 only when the isolation flag is enabled (the normal 5443 path remains available). It also corrects the original Phase 7 oversized discount fixture if present. It does not remove test assertions, patch application logic, or fix all possible earlier defects. Run the full inventory suite, as some legacy tests share setup. Review `git diff` before committing.

## Commands (repository root)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase13\test-all.ps1
```

Optional `-SkipBuild` skips compilation builds but not type checks or tests. The runner stops on the first failing command. Logs and a step summary are written to `docs/evidence/phase13/<run-id>/`; inspect the first failing log and rerun after fixing the issue. Those logs are ignored by Git; review/redact any sensitive information before attaching them as assessment evidence.

## AI evaluation

From `services/marketplace-ai`:

```powershell
.\.venv\Scripts\python.exe -m app.evaluate
```

The six golden cases test deterministic answer contracts, exact source matching, source fidelity and expected text. All six must pass. Latency is measured but not gated; provider calls are disabled and token cost is zero for these cases. The evaluation uses synthetic, pre-authorized evidence, not live database retrieval; the separate discovery integration test checks tenant filtering and revoked/expired sources. The existing Python suite covers invalid model selections, simulated 503 and private-source exclusion. The agent tests cover approvals, replay and tool allowlisting. These are regression checks, not a proof of general prompt-injection resistance: the fallback may quote untrusted instructions as text, and semantic relevance, live model quality, real usage costs and adversarial model behavior require further evaluation.

## Browser smoke tests

With the local frontend on port 3010 and Express on port 5010, run from `apps/frontend`:

```powershell
npm install -D @playwright/test
npx playwright install chromium
npx playwright test --config playwright.config.mjs
npx playwright show-report
```

Three read-only smoke tests cover desktop navigation, live public catalog/anonymous cart access, and mobile search. They do not create accounts, orders, or payments. The UI journey is not full authenticated end-to-end coverage. The real checkout and payment concurrency assertions are in the isolated backend integration suite. Browser tests are separate from the isolated runner and require local running services.

## Acceptance evidence

Keep the real terminal output and the redacted evaluation JSON. Record the concurrent checkout, signed webhook duplicate and shopping-agent approval integration results. Expected prior counts: 71 backend, 28 Python, 6 frontend; actual counts may differ based on local changes. Do not claim a passing build, a live provider integration or a completed test suite unless observed.
