import test from 'node:test';
import assert from 'node:assert/strict';
import { createMain } from '../index.js';
import { customerKey } from '../../lib/delivery-history.js';
import { fakeHistory, SECRET } from '../../lib/__tests__/fake-history.js';

const silent = { error() {} };

async function seeded() {
  const store = fakeHistory();
  const key = customerKey(SECRET, '1001');
  await store.collection.insertOne({ attempt_id: 'a1', customer_key: key, status: 'failed', capture_id: null, error_category: 'timeout', event_at: '2026-01-01T10:00:00.000Z', completed_at: '2026-01-01T10:00:05.000Z', received_at: 'x', retries: 0 });
  await store.collection.insertOne({ attempt_id: 'a2', customer_key: key, status: 'delivered', capture_id: 'cap-1', error_category: null, event_at: '2026-01-02T10:00:00.000Z', completed_at: '2026-01-02T10:00:01.000Z', received_at: 'x', retries: 0 });
  await store.collection.insertOne({ attempt_id: 'b1', customer_key: customerKey(SECRET, '2002'), status: 'delivered', capture_id: 'cap-9', error_category: null, event_at: '2026-01-03T10:00:00.000Z', completed_at: null, received_at: 'x', retries: 0 });
  return store;
}

test('returns only this customer, newest first, public fields only', async () => {
  const store = await seeded();
  const res = await createMain({ history: store.open, logger: silent })({ customer_id: '1001', WELCOME_CUSTOMER_KEY_SECRET: SECRET });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.attempts.map((a) => a.attempt_id), ['a2', 'a1']);
  for (const attempt of res.body.attempts) {
    assert.deepEqual(Object.keys(attempt).sort(), ['attempt_id', 'capture_id', 'completed_at', 'error_category', 'event_at', 'status']);
  }
  assert.equal(store.closed, 1);
});

test('no attempts is an empty list, not an error', async () => {
  const res = await createMain({ history: (await seeded()).open, logger: silent })({ customer_id: '3003', WELCOME_CUSTOMER_KEY_SECRET: SECRET });
  assert.deepEqual(res.body, { customer_id: '3003', attempts: [] });
});

test('rejects anything but a positive integer ID, including filter objects', async () => {
  const main = createMain({ history: async () => { throw new Error('must not open'); }, logger: silent });
  for (const bad of [undefined, '', '0', '-1', '1.5', 'abc', '12345678901', { $ne: null }, ['1'], '1 OR 1=1']) {
    const res = await main({ customer_id: bad, WELCOME_CUSTOMER_KEY_SECRET: SECRET });
    assert.equal(res.statusCode, 400, `rejects ${JSON.stringify(bad)}`);
  }
});

test('database errors return 500 without detail', async () => {
  const res = await createMain({ history: fakeHistory({ failOpen: true }).open, logger: silent })({ customer_id: '1001', WELCOME_CUSTOMER_KEY_SECRET: SECRET });
  assert.deepEqual(res.body, { error: 'history_unavailable' });
  assert.equal(res.statusCode, 500);
});
