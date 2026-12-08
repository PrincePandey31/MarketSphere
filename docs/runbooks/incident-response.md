# MarketSphere incident response

## First response

Record UTC time, symptom, affected components and current Git commit. Do not paste secrets, access tokens, addresses or raw production data into incident reports. Verify local and public readiness. If public exposure is unsafe, disable the specific Funnel mapping before troubleshooting. Never run `docker compose down -v` as a recovery measure.

Use the Phase 15 compose files from the repository root:

```powershell
$composeArgs = @('--env-file','deploy/.env','-f','deploy/compose.yml','-f','deploy/compose.tailscale.yml')
docker compose @composeArgs ps -a
docker compose @composeArgs logs --tail 100 api gateway ai worker
node scripts/phase15/monitor.mjs http://localhost:8090
```

Review logs locally and redact them before sharing. If a container is unhealthy, diagnose configuration, dependencies and resource pressure before restarting it. A restart is not a rollback and may interrupt users.

| Scenario | Detection | Containment / verification |
| --- | --- | --- |
| Last-item race | Isolated checkout integration suite | Only one successful purchase; verify stock and order counts. |
| Duplicate payment/refund | Isolated payment suite | Do not replay arbitrary production events; verify one capture or refund record in the test fixture. |
| Database failure | Readiness failure, PostgreSQL logs | Preserve volumes; validate backups in a scratch container before planning any cutover. |
| Provider 503/timeout | Python outage regression, provider errors | Disable optional model use if necessary; verify grounded fallback. |
| Private-route exposure | Monitor unexpected success | Disable public ingress; investigate access control; restore access only after tests. |
| Tailscale unavailable | Local checks pass but remote checks fail | Check device state and Funnel mapping; test using mobile data. |

## Recovery record

- Incident ID, UTC start/end, impact and severity
- Commit and environment, actual test results, evidence locations
- Detection, containment, root cause (or unknown), corrective actions
- Recovery verification and follow-up owner
- Measured restoration duration; actual data-loss measurement if available, otherwise unknown

No production RTO/RPO guarantee is established by the synthetic drill. A real rollback requires compatible database migrations and a verified prior image; do not blindly revert a schema or restore a dump over live data.
