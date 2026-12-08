param(
  [Parameter(Mandatory=$true)][ValidateSet('payment.succeeded','payment.failed','shipping.shipped','shipping.delivered')][string]$Type,
  [Parameter(Mandatory=$true)][string]$OrderId,
  [Parameter(Mandatory=$true)][string]$Reference,
  [int]$AmountMinor=0,
  [string]$EventId=([guid]::NewGuid().ToString()),
  [string]$Root="$HOME\MarketSphere"
)
$ErrorActionPreference='Stop'
$line=Get-Content (Join-Path $Root 'apps/backend/.env') | Where-Object { $_ -match '^MARKETSPHERE_SANDBOX_SECRET=' } | Select-Object -First 1
if (!$line) { throw 'Sandbox secret missing' }
$secret=$line.Substring('MARKETSPHERE_SANDBOX_SECRET='.Length).Trim()
$event=[ordered]@{eventId=$EventId;type=$Type;orderId=$OrderId;reference=$Reference}
if ($Type.StartsWith('payment.')) { if ($AmountMinor -le 0) { throw 'Positive AmountMinor required' }; $event.amountMinor=$AmountMinor; $event.currency='INR' }
$body=$event | ConvertTo-Json -Compress
$timestamp=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
$hmac=New-Object System.Security.Cryptography.HMACSHA256
$hmac.Key=[Text.Encoding]::UTF8.GetBytes($secret)
try { $signature=([BitConverter]::ToString($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("$timestamp.$body")))).Replace('-','').ToLowerInvariant() } finally { $hmac.Dispose() }
Invoke-RestMethod -Uri 'http://127.0.0.1:5010/api/v1/webhooks/sandbox' -Method Post -ContentType 'application/json' -Headers @{'X-Sandbox-Timestamp'=$timestamp;'X-Sandbox-Signature'=$signature} -Body ([Text.Encoding]::UTF8.GetBytes($body))
