import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptId, categorizeError, customerKey, isDuplicateKeyError, parseCustomerId, toPublicAttempt } from '../delivery-history.js';
import { SECRET } from './fake-history.js';

test('customer key is one-way, stable and secret-dependent', () => {
  assert.equal(customerKey(SECRET, '1'), customerKey(SECRET, '1'));
  assert.notEqual(customerKey(SECRET, '1'), customerKey(SECRET, '2'));
  assert.notEqual(customerKey(SECRET, '1'), customerKey(`${SECRET}x`, '1'));
  assert.throws(() => customerKey('short', '1'));
  assert.throws(() => customerKey(undefined, '1'));
});

test('attempt ID is deterministic', () => {
  assert.equal(attemptId('1:t'), attemptId('1:t'));
  assert.notEqual(attemptId('1:t'), attemptId('2:t'));
});

test('parseCustomerId accepts only positive integers', () => {
  assert.equal(parseCustomerId(42), '42');
  assert.equal(parseCustomerId('42'), '42');
  for (const bad of [0, -1, 1.5, '042', '', null, {}, '1e3', Number.MAX_SAFE_INTEGER + 1]) assert.equal(parseCustomerId(bad), null);
});

test('error categories are bounded', () => {
  assert.equal(categorizeError({ statusCode: 404 }), 'upstream_4xx');
  assert.equal(categorizeError({ statusCode: 503 }), 'upstream_5xx');
  assert.equal(categorizeError({ operation: 'validate_capture_session' }), 'invalid_session');
  assert.equal(categorizeError({ cause: { name: 'TimeoutError' } }), 'timeout');
  assert.equal(categorizeError(new Error('raw upstream body')), 'unknown');
});

test('duplicate detection and public projection', () => {
  assert.ok(isDuplicateKeyError({ name: 'DbError', httpStatusCode: 409 }));
  assert.ok(isDuplicateKeyError({ name: 'DbError', message: 'E11000 duplicate key' }));
  assert.ok(!isDuplicateKeyError({ name: 'Error', httpStatusCode: 409 }));
  assert.deepEqual(Object.keys(toPublicAttempt({ customer_key: 'k', email: 'x', status: 'delivered' })).includes('customer_key'), false);
});

test('ensureIndexes creates a unique attempt index and a customer/time index', async () => {
  const { ensureIndexes } = await import('../delivery-history.js');
  const { fakeHistory } = await import('./fake-history.js');
  const { collection } = fakeHistory();
  await ensureIndexes(collection);
  assert.deepEqual(collection.indexes, [
    { spec: { attempt_id: 1 }, options: { unique: true } },
    { spec: { customer_key: 1, event_at: -1 }, options: {} },
  ]);
});

test('openHistory uses the IMS token and the fixed region, and exposes close', async () => {
  const { openHistory, DB_REGION, COLLECTION } = await import('../delivery-history.js');
  const seen = {};
  let closed = false;
  const init = async (config) => { Object.assign(seen, config); return { connect: async () => ({ collection: (name) => { seen.name = name; return {}; }, close: async () => { closed = true; } }) }; };
  const store = await openHistory({}, { init, getToken: async () => ({ access_token: 'tok' }) });
  assert.deepEqual(seen, { token: 'tok', region: DB_REGION, name: COLLECTION });
  assert.equal(DB_REGION, 'apac');
  await store.close();
  assert.ok(closed);
});
