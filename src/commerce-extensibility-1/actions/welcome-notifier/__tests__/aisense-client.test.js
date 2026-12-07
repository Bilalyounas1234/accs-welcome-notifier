import test from 'node:test';
import assert from 'node:assert/strict';
import { notifyWelcome } from '../aisense-client.js';

const logger = { warn() {}, error() {} };
const payload = { baseUrl: 'https://example.org/capture', email: 'customer@example.org', created_at: '2026-01-01 12:00:00' };
const session = () => ({ ok: true, json: async () => ({ capture_id: 'capture-1', update_url: 'https://example.org/update/1' }) });
const accepted = { ok: true };

test('creates session then posts event timestamp and email to update_url', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1 ? session() : accepted;
  };
  assert.deepEqual(await notifyWelcome(payload, { fetchImpl, logger }), { capture_id: 'capture-1' });
  assert.deepEqual(calls.map(({ url }) => url), [payload.baseUrl, 'https://example.org/update/1']);
  assert.deepEqual(JSON.parse(calls[0].options.body), {});
  assert.deepEqual(JSON.parse(calls[1].options.body), { email: payload.email, created_at: payload.created_at });
});

test('retries transient session failure before success', async () => {
  const calls = [];
  const delays = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return calls.length === 1 ? { ok: false, status: 503 } : calls.length === 2 ? session() : accepted;
  };
  assert.deepEqual(await notifyWelcome(payload, { fetchImpl, sleep: async (ms) => delays.push(ms), logger }), { capture_id: 'capture-1' });
  assert.deepEqual(delays, [100]);
  assert.equal(calls.length, 3);
});

test('retries update failures, then fails after cap without further calls', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return calls.length === 1 ? session() : { ok: false, status: 502 };
  };
  await assert.rejects(notifyWelcome(payload, { fetchImpl, sleep: async () => {}, logger }), { name: 'CaptureError', operation: 'post_welcome_notification', statusCode: 502 });
  assert.equal(calls.length, 4);
});

test('session failure never posts update, and invalid session fails closed', async () => {
  let calls = 0;
  await assert.rejects(notifyWelcome(payload, { fetchImpl: async () => { calls++; return { ok: false, status: 503 }; }, sleep: async () => {}, logger }), { operation: 'create_capture_session' });
  assert.equal(calls, 3);
  await assert.rejects(notifyWelcome(payload, { fetchImpl: async () => ({ ok: true, json: async () => ({ capture_id: 'x', update_url: 'http://unsafe.example/' }) }), logger }), { operation: 'validate_capture_session' });
});
