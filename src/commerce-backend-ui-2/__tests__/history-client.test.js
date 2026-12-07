import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchHistory, historyActionUrl, isValidCustomerId } from '../web-src/src/lib/history-client.ts';

const ims = { imsToken: 'tok', imsOrgId: 'org@AdobeOrg' };
const HOST = '758521-customerwelcomenotif-stage.adobeio-static.net';

test('derives the runtime URL from the static host only', () => {
  assert.equal(historyActionUrl(HOST), 'https://758521-customerwelcomenotif-stage.adobeioruntime.net/api/v1/web/customer-notifications/delivery-history');
  assert.equal(historyActionUrl('evil.example'), null);
  assert.equal(historyActionUrl('a.b.adobeio-static.net'), null);
});

test('validates the customer ID before any request', async () => {
  assert.ok(isValidCustomerId('42'));
  for (const bad of ['', '0', '-1', '4.2', 'abc', '12345678901']) assert.ok(!isValidCustomerId(bad));
  let called = false;
  const res = await fetchHistory('abc', ims, { hostname: HOST, fetchImpl: async () => { called = true; } });
  assert.equal(res.kind, 'error');
  assert.equal(called, false);
});

test('sends IMS headers and distinguishes empty, data and error', async () => {
  let seen;
  const ok = (body) => async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => body }; };
  assert.deepEqual(await fetchHistory('42', ims, { hostname: HOST, fetchImpl: ok({ attempts: [] }) }), { kind: 'empty' });
  assert.equal(new URL(seen.url).searchParams.get('customer_id'), '42');
  assert.equal(seen.init.headers.Authorization, 'Bearer tok');
  assert.equal(seen.init.headers['x-gw-ims-org-id'], 'org@AdobeOrg');
  const data = await fetchHistory('42', ims, { hostname: HOST, fetchImpl: ok({ attempts: [{ attempt_id: 'a' }] }) });
  assert.equal(data.kind, 'attempts');
  const err = await fetchHistory('42', ims, { hostname: HOST, fetchImpl: async () => ({ ok: false, status: 500 }) });
  assert.equal(err.kind, 'error');
  const offline = await fetchHistory('42', ims, { hostname: HOST, fetchImpl: async () => { throw new TypeError('network'); } });
  assert.equal(offline.kind, 'error');
});
