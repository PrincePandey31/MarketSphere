# Phase 16 – incident drills and recovery

The capstone runner reuses the complete Phase 13 isolated test suite, executes a synthetic PostgreSQL backup/restore drill and checks the Phase 15 monitor. It does not stop the deployed containers or Tailscale Funnel. Run from a clean working tree with Docker Desktop running and dependencies installed. Stop local development servers if they lock generated Prisma files; the deployed Docker application may stay running.

## Run

From the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase16\incident-drill.ps1 -SkipBuild
```

Omit `-SkipBuild` for full build verification. Optionally add `-PublicUrl $url` (your own HTTPS origin) to run the read-only public monitor. A failed stage is logged and other independent stages continue. A nonzero exit code means at least one selected stage failed. The report contains actual results, never prefilled success. Check Phase 13 evidence for individual regression test details. The browser suite is separate; run it using Phase 13 instructions.

## Recovery drill

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase16\restore-drill.ps1
```

Starts a temporary PostgreSQL/pgvector container without networking or published ports, creates two synthetic rows, makes a custom-format dump, restores into a separate database and checks the vector extension, row count and total (229800 paise). The temporary container is removed in `finally`. The report includes elapsed time (local drill duration, not a guaranteed production RTO).

## Optional deployment backup

Only back up authorized data. The dump can contain account hashes, order addresses and other sensitive records. Store it outside Git in an access-controlled directory, encrypt storage as appropriate, and do not share or upload it as assessment evidence.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase16\backup.ps1 -ConfirmPrivateBackup
$backup = Get-ChildItem "$HOME\MarketSphere-private-backups" -Filter *.dump | Sort-Object LastWriteTime -Descending | Select-Object -First 1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase16\restore-drill.ps1 -BackupPath $backup.FullName
```

Backup is read-only with respect to database records, but may consume CPU, disk and I/O. The optional restore verifies successful `pg_restore`, presence of the vector extension and four expected tables. It does not validate every application record or perform a live cutover. Delete the private dump when no longer needed under your retention policy. Do not restore over an existing deployment database.

## Evidence

`docs/evidence/phase16/<run>/summary.json` and individual logs; restore reports under `restore-<id>/restore.json`. Generated evidence is ignored by Git; inspect/redact before submitting. Record the run date, commit, environment, actual results, failures and remediation. Do not report an unexecuted scenario as a pass.

## Scope

Checkout, webhook and refund concurrency are verified by earlier integration tests on a temporary database. The new Python tests simulate HTTP 503 and provider timeout; they do not shut down a real AI provider. Monitoring tests simulate network errors and unexpected protected-route access. No intentional production service outage, live rollback, automated scheduled backup or third-party payment processing is implemented. Windows/Docker scripts require local execution.
