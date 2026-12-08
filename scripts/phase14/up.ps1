param([switch]$NoBuild)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Push-Location $root
try {
  $envFile = Join-Path $root 'deploy/.env'
  if (!(Test-Path $envFile)) { throw 'Run Phase 14 installer first.' }
  if (Select-String -Path $envFile -Pattern 'replace_with_' -Quiet) { throw 'Configure real random secrets in deploy/.env first.' }
  $compose = @('compose','--env-file','deploy/.env','-f','deploy/compose.yml')
  if (!$NoBuild) {
    & docker @compose build api frontend ai
    if ($LASTEXITCODE -ne 0) { throw 'Container build failed' }
  }
  & docker @compose up -d --wait --wait-timeout 240 --no-build --pull missing
  if ($LASTEXITCODE -ne 0) { throw 'Container startup failed; inspect compose ps -a and logs.' }
  & docker @compose ps -a
} finally { Pop-Location }
