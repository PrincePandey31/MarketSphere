# Phase 15 - Tailscale deployment

This is a self-hosted demonstration, not a cloud VM. Docker Desktop, Tailscale and the Windows host must remain online. Funnel exposes the app to the public internet; Serve is private to permitted tailnet devices. Use only synthetic data and unique passwords. Before exposing the app, verify the security audit, tests and GitHub workflow, and remove or change known shared credentials (especially admin and seller accounts). Do not expose a database containing real customer data. Sandbox payments and external model calls are disabled by the configuration script; the gateway also rejects sandbox webhooks. Public checkout will not complete payment.

## Setup

1. Complete Phase 14 builds and local probes. Install Tailscale on Windows, sign in, enable MagicDNS and HTTPS when prompted.
2. From the repository root run `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase15\configure.ps1`. This sets PUBLIC_ORIGIN to the MagicDNS HTTPS origin, binds the gateway to loopback, and starts the existing images using a Compose overlay. It never opens a tunnel. It preserves secrets and database volumes. Stop if probes fail.
3. For public demonstration only, after the safety checks above, run `tailscale funnel --bg --https=443 8090` and `tailscale funnel status`. Approve the Tailscale configuration prompt if necessary. For private-only access use `tailscale serve --bg --https=443 8090` instead. Do not use both on the same HTTPS port. Review existing Serve/Funnel configuration first and do not overwrite unrelated routes.
4. Copy the exact HTTPS URL from status. Run `node scripts/phase15/monitor.mjs https://YOUR-DEVICE.YOUR-TAILNET.ts.net`. Test in an incognito browser and on a phone with Wi-Fi and Tailscale off (mobile data) for Funnel. Register a fresh synthetic customer and test login/cart. Never give public admin credentials to reviewers.
5. `node --test scripts/phase15/monitor.test.mjs` runs three local monitor unit tests. The monitor records one JSON line per run under docs/evidence/phase15/health.jsonl. It is an on-demand probe, not a managed uptime service. Review logs before sharing. Do not commit credentials or database backups.

## Operations

Use `docker compose --env-file deploy/.env -f deploy/compose.yml -f deploy/compose.tailscale.yml ps -a` or `logs --tail 100 api gateway`. The gateway deliberately does not trust an arbitrary client IP header; remote users may share a rate-limit bucket. The forwarded protocol is HTTPS for the Tailscale hostname. Do not change loopback binding to 0.0.0.0. No router port forwarding is needed.

To unpublish this HTTPS route: `tailscale funnel --bg --https=443 8090 off` (verify with `tailscale funnel status`). For Serve use `tailscale serve --bg --https=443 8090 off`. If this device has other routes, inspect the configuration before removing any. Then use `configure.ps1 -Local` to restore the local HTTP origin. Stop containers with Compose down, never down -v. If the app must be restored after a code change, rebuild with Phase 14 instructions and reapply Phase 15 configuration. Actual remote availability, authentication and container behavior require testing on the host.
