param([switch]$SkipBuild, [string]$PublicUrl)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$tag = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
$dir = Join-Path $root "docs/evidence/phase16/$tag"
New-Item -ItemType Directory -Force $dir | Out-Null
$results = New-Object System.Collections.Generic.List[object]
function Step([string]$Name,[string]$Exe,[string[]]$Arguments) {
    $start = (Get-Date).ToUniversalTime()
    $code = -1
    $old = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $Exe @Arguments 2>&1 | ForEach-Object { $_.ToString() } | Tee-Object -FilePath (Join-Path $dir "$Name.log") | Out-Host
        $code = $LASTEXITCODE
    } catch { $_.ToString() | Add-Content (Join-Path $dir "$Name.log") }
    finally { $ErrorActionPreference = $old }
    $status = if ($code -eq 0) { 'PASS' } else { 'FAIL' }
    $results.Add([pscustomobject]@{scenario=$Name;status=$status;exitCode=$code;startedUtc=$start.ToString('o');endedUtc=(Get-Date).ToUniversalTime().ToString('o')})
}
Push-Location $root
try {
    $args13 = @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/phase13/test-all.ps1')
    if ($SkipBuild) { $args13 += '-SkipBuild' }
    Step 'isolated-capstone-suite' 'powershell.exe' $args13
    Step 'synthetic-backup-restore' 'powershell.exe' @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/phase16/restore-drill.ps1')
    Step 'monitor-regression' 'node' @('--test','scripts/phase15/monitor.test.mjs')
    if ($PublicUrl) { Step 'public-readonly-monitor' 'node' @('scripts/phase15/monitor.mjs',$PublicUrl) }
} finally {
    $results.ToArray() | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $dir 'summary.json') -Encoding UTF8
    $results | Format-Table scenario,status,exitCode | Out-Host
    Pop-Location
    Write-Host "Incident evidence: $dir"
}
if (@($results | Where-Object { $_.status -ne 'PASS' }).Count -gt 0) { exit 1 }
