import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from './monitor.mjs';

const valid = async url => {
  const path = url.pathname;
  return new Response('', { status: path.endsWith('/cart') ? 401 : path.endsWith('/sandbox') ? 404 : 200, headers: { 'content-type': path === '/' ? 'text/html' : 'application/json' } });
};
test('healthy service and protected routes', async () => assert.equal((await check('https://example.test', valid)).ok, true));
test('unexpected successful private route fails', async () => {
  const result = await check('https://example.test', url => url.pathname.endsWith('/cart') ? new Response('{}', { status: 200 }) : valid(url));
  assert.equal(result.ok, false);
});
test('network error fails safely', async () => {
  const result = await check('http://localhost:8090', async () => { throw new Error('offline'); });
  assert.equal(result.ok, false);
  assert.equal(result.checks.length, 6);
});
