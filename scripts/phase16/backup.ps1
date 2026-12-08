param([switch]$ConfirmPrivateBackup)
$ErrorActionPreference = 'Stop'
if (!$ConfirmPrivateBackup) { throw 'Backup contains private database records. Use -ConfirmPrivateBackup only for an authorized local demo database.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$folder = Join-Path $HOME 'MarketSphere-private-backups'
New-Item -ItemType Directory -Force $folder | Out-Null
$tag = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
$remote = "/tmp/marketsphere-$tag.dump"
$dest = Join-Path $folder "marketsphere-$tag.dump"
$compose = @('compose','--env-file','deploy/.env','-f','deploy/compose.yml','-f','deploy/compose.tailscale.yml')
Push-Location $root
try {
    $id = (& docker @compose ps -q postgres | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $id -notmatch '^[a-f0-9]{12,64}$') { throw 'Deployment PostgreSQL container not found.' }
    try {
        & docker exec $id pg_dump -U marketsphere -d marketsphere_db -Fc -f $remote
        if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed.' }
        & docker cp "${id}:$remote" $dest
        if ($LASTEXITCODE -ne 0) { throw 'Copy failed.' }
        if (!(Test-Path -LiteralPath $dest) -or (Get-Item -LiteralPath $dest).Length -eq 0) { throw 'Backup file missing or empty.' }
        $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash
        $hash | Set-Content -LiteralPath "$dest.sha256" -Encoding ascii
        Write-Host "Private backup: $dest"
        Write-Host "SHA256: $hash"
    } finally {
        & docker exec $id rm -f $remote | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Warning 'Temporary database dump cleanup failed; inspect the container.' }
    }
} finally { Pop-Location }
