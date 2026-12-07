import {
  HISTORY_LIMIT, PUBLIC_FIELDS, customerKey, openHistory, parseCustomerId, toPublicAttempt,
} from '../lib/delivery-history.js';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body });

/**
 * Read-only welcome-delivery history for one customer.
 * Web action with require-adobe-auth: the caller must send an IMS token and org header.
 * Input: customer_id, and optionally before (cursor from next_cursor). The lookup key is derived here; no caller-supplied filter reaches the database.
 */
export function createMain({ history = openHistory, logger = console } = {}) {
  return async function main(params) {
    const customerId = parseCustomerId(params?.customer_id);
    if (!customerId) return json(400, { error: 'invalid_customer_id' });

    // Optional keyset cursor: only attempts strictly older than this ISO-8601 UTC timestamp.
    const before = params?.before;
    if (before !== undefined && (typeof before !== 'string' || !ISO_UTC.test(before) || Number.isNaN(Date.parse(before)))) {
      return json(400, { error: 'invalid_cursor' });
    }

    let key;
    try {
      key = customerKey(params?.WELCOME_CUSTOMER_KEY_SECRET, customerId);
    } catch (error) {
      logger.error({ operation: 'derive_customer_key', errorType: error?.name ?? 'Error' });
      return json(500, { error: 'configuration_error' });
    }

    let store;
    try {
      store = await history(params);
      const projection = Object.fromEntries([['_id', 0], ...PUBLIC_FIELDS.map((field) => [field, 1])]);
      const docs = await store.collection
        .find(before ? { customer_key: key, event_at: { $lt: before } } : { customer_key: key })
        .project(projection)
        .sort({ event_at: -1 })
        .limit(HISTORY_LIMIT)
        .toArray();
      const attempts = docs.map(toPublicAttempt);
      const nextCursor = attempts.length === HISTORY_LIMIT ? attempts.at(-1).event_at : null;
      return json(200, { customer_id: customerId, attempts, next_cursor: nextCursor });
    } catch (error) {
      logger.error({ operation: 'read_delivery_history', errorType: error?.name ?? 'Error', statusCode: error?.httpStatusCode ?? null });
      return json(500, { error: 'history_unavailable' });
    } finally {
      await store?.close?.();
    }
  };
}

export const main = createMain();
