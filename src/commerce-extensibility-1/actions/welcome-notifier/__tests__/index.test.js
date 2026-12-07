import test from 'node:test';
import assert from 'node:assert/strict';
import { createMain, DEFAULT_CAPTURE_URL, toIsoUtc } from '../index.js';
import { notifyWelcome } from '../aisense-client.js';
import { fakeHistory, SECRET } from '../../lib/__tests__/fake-history.js';

const stamp = '2026-01-01 12:00:00';
const EMAIL = 'customer@example.org';
const value = (overrides = {}) => ({ entity_id: '1001', email: EMAIL, created_at: stamp, updated_at: stamp, ...overrides });
const event = (v = value()) => ({ WELCOME_CUSTOMER_KEY_SECRET: SECRET, data: { value: v } });
const silent = { error() {}, warn() {} };

function harness({ configValue, store = fakeHistory(), notify, logger = silent } = {}) {
  const calls = [];
  let reads = 0;
  const init = async ({ schema }) => assert.equal(schema[0].name, 'aisenseWebhookCaptureUrl');
  const read = async (key, scope) => {
    reads++;
    assert.equal(key, 'aisenseWebhookCaptureUrl');
    assert.deepEqual(scope, { code: 'global', level: 'global' });
    return { config: configValue === undefined ? null : { value: configValue } };
  };
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return calls.length % 2 === 1
      ? { ok: true, json: async () => ({ capture_id: 'cap-42', update_url: `${new URL(url).origin}/updates/42` }) }
      : { ok: true };
  };
  const main = createMain({
    init, read, selector: (code, level) => ({ code, level }),
    notify: notify ?? ((data) => notifyWelcome(data, { fetchImpl, logger: silent })),
    history: store.open, logger,
  });
  return { main, calls, store, get reads() { return reads; } };
}

test('new customer is notified and recorded as delivered without PII', async () => {
  const ctx = harness();
  assert.deepEqual(await ctx.main(event()), { statusCode: 200, body: { capture_id: 'cap-42' } });
  assert.equal(ctx.calls[0].url, DEFAULT_CAPTURE_URL);
  assert.equal(ctx.calls[1].url, 'https://aisenseapi.com/updates/42');
  assert.deepEqual(JSON.parse(ctx.calls[1].options.body), { email: EMAIL, created_at: stamp });
  const [doc] = ctx.store.collection.docs;
  assert.equal(doc.status, 'delivered');
  assert.equal(doc.capture_id, 'cap-42');
  assert.equal(doc.event_at, '2026-01-01T12:00:00.000Z');
  assert.match(doc.customer_key, /^[0-9a-f]{64}$/);
  assert.match(doc.attempt_id, /^[0-9a-f]{64}$/);
  const stored = JSON.stringify(ctx.store.collection.docs);
  assert.ok(!stored.includes(EMAIL) && !stored.includes('1001'), 'no email or raw customer ID persisted');
  assert.equal(ctx.store.closed, 1);
});

test('Commerce double save (updated_at 1 s later) and I/O redelivery send exactly one welcome', async () => {
  const ctx = harness();
  const first = await ctx.main(event(value({ updated_at: '2026-01-01 12:00:01' })));
  const second = await ctx.main(event());
  const redelivery = await ctx.main(event());
  assert.equal(first.body.capture_id, 'cap-42');
  assert.deepEqual(second, { statusCode: 200, body: { skipped: true, reason: 'duplicate' } });
  assert.deepEqual(redelivery, second);
  assert.equal(ctx.calls.length, 2, 'one session + one notification');
  assert.equal(ctx.store.collection.docs.length, 1);
});

test('a failed attempt is retried on redelivery and the retry is counted', async () => {
  let fail = true;
  const store = fakeHistory();
  const notify = async () => { if (fail) throw Object.assign(new Error('x'), { statusCode: 503 }); return { capture_id: 'cap-7' }; };
  const ctx = harness({ store, notify });
  assert.deepEqual(await ctx.main(event()), { statusCode: 502, body: { error: 'notification_failed' } });
  assert.equal(store.collection.docs[0].status, 'failed');
  assert.equal(store.collection.docs[0].error_category, 'upstream_5xx');
  fail = false;
  assert.deepEqual(await ctx.main(event()), { statusCode: 200, body: { capture_id: 'cap-7' } });
  assert.equal(store.collection.docs[0].status, 'delivered');
  assert.equal(store.collection.docs[0].retries, 1);
});

test('merchant override controls capture session endpoint', async () => {
  const ctx = harness({ configValue: 'https://merchant.example/capture' });
  assert.equal((await ctx.main(event())).body.capture_id, 'cap-42');
  assert.equal(ctx.calls[0].url, 'https://merchant.example/capture');
});

test('updates and invalid payloads skip before history, config or outbound HTTP', async () => {
  const ctx = harness();
  for (const bad of [
    value({ updated_at: '2026-01-02 12:00:00' }),
    value({ updated_at: '2025-12-31 12:00:00' }),
    value({ email: 'not-an-email' }),
    value({ email: undefined }),
    value({ created_at: undefined }),
    value({ created_at: 'not-a-date', updated_at: 'not-a-date' }),
    value({ entity_id: undefined }),
    value({ entity_id: '0' }),
    value({ entity_id: { $ne: null } }),
  ]) assert.deepEqual(await ctx.main(event(bad)), { statusCode: 200, body: { skipped: true } });
  assert.equal(ctx.reads, 0);
  assert.equal(ctx.calls.length, 0);
  assert.equal(ctx.store.collection.docs.length, 0);
});

test('malformed config URL falls back to original default', async () => {
  for (const malformed of ['not-a-url', 'http://insecure.example/', 'https://user:password@example.org/']) {
    const ctx = harness({ configValue: malformed });
    assert.equal((await ctx.main(event())).body.capture_id, 'cap-42');
    assert.equal(ctx.calls[0].url, DEFAULT_CAPTURE_URL);
  }
});

test('missing secret, history outage, config failure and outbound failure fail safely without logging email', async () => {
  const logged = [];
  const logger = { error: (e) => logged.push(JSON.stringify(e)), warn: (e) => logged.push(JSON.stringify(e)) };
  const noSecret = harness({ logger });
  assert.deepEqual(await noSecret.main({ data: { value: value() } }), { statusCode: 500, body: { error: 'configuration_error' } });

  const down = harness({ store: fakeHistory({ failOpen: true }), logger });
  assert.deepEqual(await down.main(event()), { statusCode: 500, body: { error: 'history_unavailable' } });
  assert.equal(down.calls.length, 0, 'fail closed: no welcome without history');

  const store = fakeHistory();
  const broken = createMain({ init: async () => { throw new Error('secret'); }, history: store.open, logger });
  assert.deepEqual(await broken(event()), { statusCode: 500, body: { error: 'configuration_error' } });
  assert.equal(store.collection.docs[0].error_category, 'config');

  const failing = createMain({ init: async () => {}, read: async () => ({ config: null }), selector: () => ({}), notify: async () => { throw new Error('external failure'); }, history: fakeHistory().open, logger });
  assert.deepEqual(await failing(event()), { statusCode: 502, body: { error: 'notification_failed' } });
  assert.ok(logged.every((line) => !line.includes(EMAIL)), 'email never logged');
});

test('toIsoUtc normalises Commerce timestamps', () => {
  assert.equal(toIsoUtc('2026-01-01 12:00:00'), '2026-01-01T12:00:00.000Z');
  assert.equal(toIsoUtc('2026-01-01T12:00:00Z'), '2026-01-01T12:00:00.000Z');
  assert.equal(toIsoUtc('nope'), null);
});

test('Commerce double save delivered concurrently on a fresh database sends one welcome', async () => {
  // Stage 2026-12-07: no unique index existed, both deliveries inserted and both sent.
  const ctx = harness({ store: fakeHistory() });
  const results = await Promise.all([
    ctx.main(event(value({ updated_at: stamp }))),
    ctx.main(event(value({ updated_at: '2026-01-01 12:00:01' }))),
  ]);
  const captured = results.filter((r) => r.body.capture_id);
  const duplicates = results.filter((r) => r.body.reason === 'duplicate');
  assert.equal(captured.length, 1);
  assert.equal(duplicates.length, 1);
  assert.equal(ctx.calls.length, 2, 'one capture POST + one update POST');
  assert.equal(ctx.store.collection.docs.length, 1);
  assert.ok(ctx.store.collection.indexes.some((i) => i.options.unique && 'attempt_id' in i.spec));
});

test('index creation failure fails closed without sending', async () => {
  const failIndex = Object.assign(new Error('conflict'), { name: 'DbError', httpStatusCode: 409 });
  const ctx = harness({ store: fakeHistory({ failIndex }) });
  assert.deepEqual(await ctx.main(event()), { statusCode: 500, body: { error: 'history_unavailable' } });
  assert.equal(ctx.calls.length, 0);
  assert.equal(ctx.store.collection.docs.length, 0);
  assert.equal(ctx.store.closed, 1);
});
