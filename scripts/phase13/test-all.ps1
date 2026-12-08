param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
$evidence = Join-Path $Root "docs/evidence/phase13/$stamp"
New-Item -ItemType Directory -Force $evidence | Out-Null
$pgName = "marketsphere-test-pg-$stamp"
$redisName = "marketsphere-test-redis-$stamp"
$pgStarted = $false; $redisStarted = $false
$report = New-Object System.Collections.Generic.List[object]
$vars = @('DATABASE_URL','REDIS_URL','NODE_ENV','AUTH_ACCESS_SECRET','MARKETSPHERE_ISOLATED_TEST','MARKETSPHERE_AGENT_ENABLED','MARKETSPHERE_MODEL_ENABLED','MARKETSPHERE_SERVICE_KEY','MARKETSPHERE_SANDBOX_ENABLED','MARKETSPHERE_SANDBOX_SECRET','MARKETSPHERE_AI_URL')
$old = @{}
foreach ($v in $vars) { $old[$v] = [Environment]::GetEnvironmentVariable($v,'Process') }
function Run-Step([string]$Name,[string]$Exe,[string[]]$ArgsList) {
 $start = (Get-Date).ToUniversalTime()
 Write-Host "`n=== $Name ==="
 $prev = $ErrorActionPreference
 try {
  $ErrorActionPreference = 'Continue'
  & $Exe @ArgsList 2>&1 | ForEach-Object { $_.ToString() } | Tee-Object -FilePath (Join-Path $evidence "$Name.log") | Out-Host
  $code = $LASTEXITCODE
 } finally { $ErrorActionPreference = $prev }
 $report.Add([pscustomobject]@{step=$Name;exitCode=$code;startedUtc=$start.ToString('o');endedUtc=(Get-Date).ToUniversalTime().ToString('o')})
 if ($code -ne 0) { throw "$Name failed (exit $code). See evidence logs." }
}
function Docker-Checked([string[]]$Arguments) {
 & docker @Arguments
 if ($LASTEXITCODE -ne 0) { throw 'Docker command failed. Inspect Docker Desktop and test port availability.' }
}
function Wait-Container([string]$Name,[string[]]$Probe) {
 for ($i=0;$i -lt 60;$i++) {
  & docker exec $Name @Probe 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { return }
  Start-Sleep -Seconds 2
 }
 throw "Container not ready: $Name"
}
Push-Location $Root
try {
 Docker-Checked @('info','--format','{{.ServerVersion}}')
 $password = [guid]::NewGuid().ToString('N')
 Docker-Checked @('run','-d','--rm','--name',$pgName,'-p','127.0.0.1:55443:5432','-e','POSTGRES_USER=marketsphere','-e',"POSTGRES_PASSWORD=$password",'-e','POSTGRES_DB=marketsphere_db','pgvector/pgvector:pg16-trixie')
 $pgStarted = $true
 Docker-Checked @('run','-d','--rm','--name',$redisName,'-p','127.0.0.1:56383:6379','redis:7.4-alpine')
 $redisStarted = $true
 Wait-Container $pgName @('pg_isready','-h','127.0.0.1','-U','marketsphere','-d','marketsphere_db')
 Wait-Container $redisName @('redis-cli','ping')
 $env:DATABASE_URL = "postgresql://marketsphere:${password}@127.0.0.1:55443/marketsphere_db"
 $env:REDIS_URL = 'redis://127.0.0.1:56383'
 $env:NODE_ENV = 'test'
 $env:MARKETSPHERE_ISOLATED_TEST = '1'
 $env:AUTH_ACCESS_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
 $env:MARKETSPHERE_SERVICE_KEY = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
 $env:MARKETSPHERE_SANDBOX_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
 $env:MARKETSPHERE_SANDBOX_ENABLED = '1'
 $env:MARKETSPHERE_AGENT_ENABLED = '1'
 $env:MARKETSPHERE_MODEL_ENABLED = '0'
 $env:MARKETSPHERE_AI_URL = 'http://127.0.0.1:1'
 Set-Location (Join-Path $Root 'apps/backend')
 Run-Step 'db-validate' 'npx.cmd' @('prisma','validate','--config','prisma7.config.ts')
 Run-Step 'db-migrate' 'npx.cmd' @('prisma','migrate','deploy','--config','prisma7.config.ts')
 Run-Step 'db-generate' 'npx.cmd' @('prisma','generate','--config','prisma7.config.ts')
 Run-Step 'backend-typecheck' 'npm.cmd' @('run','typecheck')
 Run-Step 'backend-tests' 'npm.cmd' @('test','--','--maxWorkers=1','--testTimeout=30000','--hookTimeout=30000')
 if (!$SkipBuild) { Run-Step 'backend-build' 'npm.cmd' @('run','build') }
 Set-Location (Join-Path $Root 'services/marketplace-ai')
 $python = Join-Path (Get-Location).Path '.venv/Scripts/python.exe'
 if (!(Test-Path $python)) { throw 'Python virtual environment missing; complete Phase 8 first.' }
 Run-Step 'python-tests' $python @('-m','pytest','-q')
 Run-Step 'ai-evaluation' $python @('-m','app.evaluate','--output',(Join-Path $evidence 'ai-evaluation.json'))
 Set-Location (Join-Path $Root 'apps/frontend')
 Run-Step 'frontend-typecheck' 'npm.cmd' @('run','typecheck')
 Run-Step 'frontend-tests' 'npm.cmd' @('test')
 if (!$SkipBuild) {
  Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
  Run-Step 'frontend-build' 'npm.cmd' @('run','build')
 }
 Write-Host 'All selected checks passed.'
} finally {
 if ($redisStarted) { & docker rm -f $redisName | Out-Null }
 if ($pgStarted) { & docker rm -f $pgName | Out-Null }
 foreach ($v in $vars) { [Environment]::SetEnvironmentVariable($v,$old[$v],'Process') }
 $report.ToArray() | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $evidence 'steps.json') -Encoding UTF8
 Pop-Location
 Write-Host "Evidence: $evidence"
}
