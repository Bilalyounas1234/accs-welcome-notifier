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
