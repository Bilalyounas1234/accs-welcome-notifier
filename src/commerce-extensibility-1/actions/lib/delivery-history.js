import { createHash, createHmac } from 'node:crypto';
import libDb from '@adobe/aio-lib-db';
import { generateAccessToken } from '@adobe/aio-lib-core-auth';

/** Must match application.runtimeManifest.database.region in app.config.yaml. */
export const DB_REGION = 'apac';
export const COLLECTION = 'welcome_delivery_history';
export const HISTORY_LIMIT = 50;

export const STATUS = Object.freeze({
  RECEIVED: 'received',
  DELIVERED: 'delivered',
  FAILED: 'failed',
});

export const ERROR_CATEGORY = Object.freeze({
  CONFIG: 'config',
  UPSTREAM_4XX: 'upstream_4xx',
  UPSTREAM_5XX: 'upstream_5xx',
  TIMEOUT: 'timeout',
  INVALID_SESSION: 'invalid_session',
  UNKNOWN: 'unknown',
});

/** Fields a read may return. Anything else in a document is never sent to a caller. */
export const PUBLIC_FIELDS = Object.freeze(['attempt_id', 'status', 'capture_id', 'error_category', 'event_at', 'completed_at']);

const CUSTOMER_ID_PATTERN = /^[1-9]\d{0,9}$/;

/**
 * Accepts only a positive integer customer entity ID (number or digit string).
 * Returns the canonical string form, or null for anything else.
 */
export function parseCustomerId(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && CUSTOMER_ID_PATTERN.test(value)) return value;
  return null;
}

/** One-way customer key: HMAC-SHA256 of the entity ID. Never reversible to an identity without the secret. */
export function customerKey(secret, customerId) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('customer key secret missing or too short');
  return createHmac('sha256', secret).update(`customer:${customerId}`).digest('hex');
}

/** Deterministic attempt ID: a redelivered event resolves to the same attempt. */
export function attemptId(eventKey) {
  return createHash('sha256').update(`welcome:${eventKey}`).digest('hex');
}

/** Bounded error category; never a raw upstream response. */
export function categorizeError(error) {
  const status = error?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) return ERROR_CATEGORY.UPSTREAM_4XX;
  if (typeof status === 'number' && status >= 500) return ERROR_CATEGORY.UPSTREAM_5XX;
  if (error?.operation === 'validate_capture_session' || error?.operation === 'parse_capture_session') return ERROR_CATEGORY.INVALID_SESSION;
  const name = error?.cause?.name ?? error?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return ERROR_CATEGORY.TIMEOUT;
  return ERROR_CATEGORY.UNKNOWN;
}

/**
 * Unique-index violation. The aio-lib-db error code for this is not documented,
 * so match on status 409 or the server message. Verify against Stage.
 */
export function isDuplicateKeyError(error) {
  if (error?.name !== 'DbError') return false;
  return error.httpStatusCode === 409 || /duplicate key|E11000/i.test(error.message ?? '');
}

/** Keeps only public fields, so a stored field can never leak through a read by accident. */
export function toPublicAttempt(doc) {
  return Object.fromEntries(PUBLIC_FIELDS.map((field) => [field, doc?.[field] ?? null]));
}

/**
 * Opens the history collection with the action's include-ims-credentials token.
 * Returns { collection, close }. Callers must always call close().
 */
export async function openHistory(params, { init = libDb.init, getToken = generateAccessToken } = {}) {
  const token = await getToken(params);
  const db = await init({ token: token.access_token, region: DB_REGION });
  const client = await db.connect();
  return {
    collection: await client.collection(COLLECTION),
    close: () => client.close(),
  };
}

/** Indexes: unique attempt, and per-customer newest first. */
export async function ensureIndexes(collection) {
  await collection.createIndex({ attempt_id: 1 }, { unique: true });
  await collection.createIndex({ customer_key: 1, event_at: -1 });
}
