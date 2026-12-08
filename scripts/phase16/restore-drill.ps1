param([string]$BackupPath)
$ErrorActionPreference = 'Stop'
$tag = [guid]::NewGuid().ToString('N').Substring(0,12)
$name = "marketsphere-restore-$tag"
$started = $false
$timer = [Diagnostics.Stopwatch]::StartNew()
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$dir = Join-Path $root "docs/evidence/phase16/restore-$tag"
New-Item -ItemType Directory -Force $dir | Out-Null
$report = [ordered]@{startedUtc=(Get-Date).ToUniversalTime().ToString('o'); mode='synthetic'; status='FAIL'; elapsedMs=0}
function D([string[]]$Arguments) {
    $out = & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Docker operation failed: $($Arguments[0])" }
    return $out
}
try {
    if ($BackupPath) {
        $BackupPath = (Resolve-Path -LiteralPath $BackupPath).Path
        $report.mode = 'deployment-backup'
        $report.sha256 = (Get-FileHash -LiteralPath $BackupPath -Algorithm SHA256).Hash
    }
    D @('run','-d','--rm','--name',$name,'--network','none','-e','POSTGRES_USER=marketsphere','-e',('POSTGRES_PASSWORD=' + [guid]::NewGuid().ToString('N')),'-e','POSTGRES_DB=source_db','pgvector/pgvector:pg16-trixie') | Out-Null
    $started = $true
    $ready = $false
    for ($i=0; $i -lt 60; $i++) {
        & docker exec $name pg_isready -U marketsphere -d source_db -h 127.0.0.1 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        Start-Sleep -Seconds 2
    }
    if (!$ready) { throw 'Temporary PostgreSQL did not become ready.' }
    if ($BackupPath) {
        D @('cp',$BackupPath,"${name}:/tmp/recovery.dump") | Out-Null
    } else {
        $sql = 'CREATE EXTENSION vector; CREATE TABLE recovery_fixture (id integer PRIMARY KEY, amount_minor integer NOT NULL CHECK (amount_minor >= 0), feature vector(3)); INSERT INTO recovery_fixture VALUES (1,149900,''[1,0,0]''),(2,79900,''[0,1,0]'');'
        D @('exec',$name,'psql','-U','marketsphere','-d','source_db','-v','ON_ERROR_STOP=1','-c',$sql) | Out-Null
        D @('exec',$name,'pg_dump','-U','marketsphere','-d','source_db','-Fc','-f','/tmp/recovery.dump') | Out-Null
    }
    D @('exec',$name,'createdb','-U','marketsphere','restored_db') | Out-Null
    D @('exec',$name,'pg_restore','-U','marketsphere','-d','restored_db','--exit-on-error','--no-owner','--no-privileges','/tmp/recovery.dump') | Out-Null
    $vector = (D @('exec',$name,'psql','-U','marketsphere','-d','restored_db','-At','-c',"SELECT count(*) FROM pg_extension WHERE extname='vector';") | Out-String).Trim()
    if ($vector -ne '1') { throw 'Vector extension missing from restore.' }
    if (!$BackupPath) {
        $query = 'SELECT count(*) || '':'' || sum(amount_minor) FROM recovery_fixture;'
        $actual = (D @('exec',$name,'psql','-U','marketsphere','-d','restored_db','-At','-c',$query) | Out-String).Trim()
        if ($actual -ne '2:229800') { throw "Restored fixture totals differ: $actual" }
        $report.fixtureRows = 2; $report.fixtureTotalMinor = 229800
    } else {
        $query = 'SELECT count(*) FROM information_schema.tables WHERE table_schema = ''public'' AND table_name IN (''Order'',''Payment'',''KnowledgeChunk'',''ShoppingWorkflow'');'
        $actual = (D @('exec',$name,'psql','-U','marketsphere','-d','restored_db','-At','-c',$query) | Out-String).Trim()
        if ($actual -ne '4') { throw 'Expected four application tables in restored schema.' }
        $report.requiredTables = 4
    }
    $report.vectorExtension = $true
    $report.status = 'PASS'
} finally {
    if ($started) {
        & docker rm -f $name | Out-Null
        if ($LASTEXITCODE -ne 0) { $report.status = 'FAIL'; $report.cleanupFailed = $true }
    }
    $timer.Stop()
    $report.elapsedMs = $timer.ElapsedMilliseconds
    $report.endedUtc = (Get-Date).ToUniversalTime().ToString('o')
    $report | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $dir 'restore.json') -Encoding UTF8
    Write-Host "Restore drill evidence: $dir"
}
if ($report.status -ne 'PASS') { throw 'Restore drill did not pass.' }
Write-Host 'Restore drill passed. No deployment database was modified.'
