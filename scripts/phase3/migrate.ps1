param([string]$Root = "$HOME\MarketSphere")
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $Root 'apps/backend')
try {
  npx prisma validate --config prisma7.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Schema validation failed.' }
  $existing = @(Get-ChildItem prisma/migrations -Directory | Where-Object Name -like '*_commerce_database')
  if ($existing.Count -ne 0) { throw 'Commerce migration already exists. Inspect it before rerunning; do not generate duplicates.' }
  npx prisma migrate dev --config prisma7.config.ts --name commerce_database --create-only
  if ($LASTEXITCODE -ne 0) { throw 'Migration generation failed. Do not reset your database.' }
  $created = @(Get-ChildItem prisma/migrations -Directory | Where-Object Name -like '*_commerce_database')
  if ($created.Count -ne 1) { throw 'Expected exactly one new commerce migration.' }
  $file = Join-Path $created[0].FullName 'migration.sql'
  $sql = Get-Content $file -Raw
  $checks = Get-Content (Join-Path $PSScriptRoot 'constraints.sql') -Raw
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText($file, "CREATE EXTENSION IF NOT EXISTS vector;`n`n" + $sql + "`n" + $checks, $encoding)
  npx prisma migrate deploy --config prisma7.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Migration deployment failed. Inspect the database and migration status.' }
  npx prisma generate --config prisma7.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Client generation failed.' }
  npx prisma migrate status --config prisma7.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Migration status check failed.' }
} finally { Pop-Location }
