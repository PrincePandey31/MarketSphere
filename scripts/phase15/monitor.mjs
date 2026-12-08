import { appendFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

export async function check(origin, request = fetch) {
  const base = new URL(origin);
  if (base.username || base.password || base.search || base.hash || base.pathname !== '/' || !['http:', 'https:'].includes(base.protocol)) throw new Error('Use a plain HTTP(S) origin');
  const endpoints = [['/', 200, 'text/html'], ['/health', 200, 'application/json'], ['/ready', 200, 'application/json'], ['/api/v1/catalog/products', 200, 'application/json'], ['/api/v1/commerce/cart', 401, 'application/json'], ['/api/v1/webhooks/sandbox', 404, '']];
  const checks = [];
  for (const [path, expected, contentType] of endpoints) {
    const start = performance.now();
    try {
      const response = await request(new URL(path, base), { redirect: 'manual', signal: AbortSignal.timeout(15000), cache: 'no-store' });
      const ok = response.status === expected && (!contentType || (response.headers.get('content-type') || '').includes(contentType));
      await response.body?.cancel();
      checks.push({ path, expected, status: response.status, ok, latencyMs: Math.round(performance.now() - start) });
    } catch {
      checks.push({ path, expected, status: null, ok: false, latencyMs: Math.round(performance.now() - start) });
    }
  }
  return { time: new Date().toISOString(), origin: base.origin, ok: checks.every(c => c.ok), checks };
}

async function main() {
  const origin = process.argv[2] || 'http://localhost:8090';
  const report = await check(origin);
  const dir = resolve('docs/evidence/phase15');
  await mkdir(dir, { recursive: true });
  await appendFile(resolve(dir, 'health.jsonl'), JSON.stringify(report) + '\n');
  for (const c of report.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.path} ${c.status ?? 'network error'} ${c.latencyMs}ms`);
  process.exitCode = report.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
