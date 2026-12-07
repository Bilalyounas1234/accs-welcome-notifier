import test from 'node:test';
import assert from 'node:assert/strict';
import { createMain, DEFAULT_CAPTURE_URL } from '../index.js';
import { notifyWelcome } from '../aisense-client.js';

const stamp = '2026-01-01 12:00:00';
const event = (value = { email: 'customer@example.org', created_at: stamp, updated_at: stamp }) => ({ data: { value } });
const logger = { error() {}, warn() {} };

function harness(configValue) {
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
      ? { ok: true, json: async () => ({ capture_id: 'cap-42', update_url: 'https://example.org/updates/42' }) }
      : { ok: true };
  };
  const main = createMain({ init, read, selector: (code, level) => ({ code, level }), notify: (data) => notifyWelcome(data, { fetchImpl, logger }), logger });
  return { main, calls, get reads() { return reads; } };
}

test('new customer uses default and sends the original event timestamp', async () => {
  const ctx = harness();
  assert.deepEqual(await ctx.main(event()), { statusCode: 200, body: { capture_id: 'cap-42' } });
  assert.equal(ctx.calls[0].url, DEFAULT_CAPTURE_URL);
  assert.equal(ctx.calls[1].url, 'https://example.org/updates/42');
  assert.deepEqual(JSON.parse(ctx.calls[1].options.body), { email: 'customer@example.org', created_at: stamp });
});

test('merchant override controls capture session endpoint', async () => {
  const ctx = harness('https://merchant.example/capture');
  assert.equal((await ctx.main(event())).body.capture_id, 'cap-42');
  assert.equal(ctx.calls[0].url, 'https://merchant.example/capture');
});

test('updates and invalid payloads skip before config reads or outbound HTTP', async () => {
  const ctx = harness();
  for (const bad of [
    { email: 'customer@example.org', created_at: stamp, updated_at: '2026-01-02 12:00:00' },
    { email: 'not-an-email', created_at: stamp, updated_at: stamp },
    { created_at: stamp, updated_at: stamp },
    { email: 'customer@example.org', updated_at: stamp },
    { email: 'customer@example.org', created_at: 'not-a-date', updated_at: 'not-a-date' },
  ]) assert.deepEqual(await ctx.main(event(bad)), { statusCode: 200, body: { skipped: true } });
  assert.equal(ctx.reads, 0);
  assert.equal(ctx.calls.length, 0);
});

test('malformed config URL falls back to original default', async () => {
  for (const malformed of ['not-a-url', 'http://insecure.example/', 'https://user:password@example.org/']) {
    const ctx = harness(malformed);
    assert.equal((await ctx.main(event())).body.capture_id, 'cap-42');
    assert.equal(ctx.calls[0].url, DEFAULT_CAPTURE_URL);
  }
});

test('config failure returns 500, outbound failure returns 502 without leaking customer email', async () => {
  const broken = createMain({ init: async () => { throw new Error('secret'); }, logger });
  assert.deepEqual(await broken(event()), { statusCode: 500, body: { error: 'configuration_error' } });
  const failing = createMain({ init: async () => {}, read: async () => ({ config: null }), selector: () => ({}), notify: async () => { throw new Error('external failure'); }, logger });
  assert.deepEqual(await failing(event()), { statusCode: 502, body: { error: 'notification_failed' } });
});
