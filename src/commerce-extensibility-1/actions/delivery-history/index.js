import {
  HISTORY_LIMIT, PUBLIC_FIELDS, customerKey, openHistory, parseCustomerId, toPublicAttempt,
} from '../lib/delivery-history.js';

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body });

/**
 * Read-only welcome-delivery history for one customer.
 * Web action with require-adobe-auth: the caller must send an IMS token and org header.
 * Input: customer_id only. The lookup key is derived here; no caller-supplied filter reaches the database.
 */
export function createMain({ history = openHistory, logger = console } = {}) {
  return async function main(params) {
    const customerId = parseCustomerId(params?.customer_id);
    if (!customerId) return json(400, { error: 'invalid_customer_id' });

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
        .find({ customer_key: key })
        .project(projection)
        .sort({ event_at: -1 })
        .limit(HISTORY_LIMIT)
        .toArray();
      return json(200, { customer_id: customerId, attempts: docs.map(toPublicAttempt) });
    } catch (error) {
      logger.error({ operation: 'read_delivery_history', errorType: error?.name ?? 'Error', statusCode: error?.httpStatusCode ?? null });
      return json(500, { error: 'history_unavailable' });
    } finally {
      await store?.close?.();
    }
  };
}

export const main = createMain();
