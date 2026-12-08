param([switch]$Local)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Push-Location $root
try {
    $origin = 'http://localhost:8090'
    if (!$Local) {
        $raw = & tailscale status --json
        if ($LASTEXITCODE -ne 0) { throw 'Tailscale status failed. Log in first.' }
        $status = ($raw -join "`n") | ConvertFrom-Json
        if ($status.BackendState -ne 'Running') { throw 'Tailscale is not connected.' }
        $dns = ([string]$status.Self.DNSName).TrimEnd('.')
        if ($dns -notmatch '^[a-zA-Z0-9-]+\.[a-zA-Z0-9-]+\.ts\.net$') { throw 'Expected a Tailscale MagicDNS hostname. Check MagicDNS settings.' }
        $origin = 'https://' + $dns.ToLowerInvariant()
    }
    $path = Join-Path $root 'deploy/.env'
    $text = [IO.File]::ReadAllText($path)
    if ($text -match 'replace_with_') { throw 'Configure Phase 14 secrets first.' }
    $settings = [ordered]@{
        PUBLIC_ORIGIN = $origin
        GATEWAY_BIND = '127.0.0.1'
        MARKETSPHERE_SANDBOX_ENABLED = '0'
        MARKETSPHERE_MODEL_ENABLED = '0'
    }
    foreach ($key in $settings.Keys) {
        $pattern = '(?m)^' + [regex]::Escape($key) + '=.*$'
        $line = "$key=$($settings[$key])"
        $matches = [regex]::Matches($text, $pattern)
        if ($matches.Count -gt 1) { throw "Duplicate configuration key: $key" }
        if ($matches.Count -eq 1) { $text = [regex]::Replace($text, $pattern, $line) }
        else { $text = $text.TrimEnd() + "`n$line`n" }
        [Environment]::SetEnvironmentVariable($key, $settings[$key], 'Process')
    }
    [IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
    $compose = @('compose','--env-file','deploy/.env','-f','deploy/compose.yml','-f','deploy/compose.tailscale.yml')
    & docker @compose config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Compose configuration failed.' }
    & docker @compose up -d --wait --wait-timeout 240 --no-build
    if ($LASTEXITCODE -ne 0) { throw 'Deployment startup failed. Check compose logs.' }
    & node scripts/phase14/probe.mjs http://localhost:8090
    if ($LASTEXITCODE -ne 0) { throw 'Local smoke checks failed. Do not publish yet.' }
    Write-Host "Configured origin: $origin"
    Write-Host 'No public tunnel was started by this script.'
} finally { Pop-Location }
