import { initialize, getConfigurationByKey, byCodeAndLevel } from '@adobe/aio-commerce-lib-config';
import schema from '../../../commerce-configuration-1/.generated/configuration-schema.json' with { type: 'json' };
import { notifyWelcome } from './aisense-client.js';
import {
  STATUS, ERROR_CATEGORY, attemptId, customerKey, categorizeError, ensureIndexes, isDuplicateKeyError, openHistory, parseCustomerId,
} from '../lib/delivery-history.js';

export const DEFAULT_CAPTURE_URL = 'https://aisenseapi.com/services/v1/webhook_capture';

/**
 * A save is treated as a new account when updated_at is within this window of created_at.
 * Commerce can fire two saves about 1 s apart for one new customer; the delivery history
 * dedupes them, so this window only has to separate creation from later edits.
 */
export const NEW_CUSTOMER_WINDOW_MS = 60_000;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function captureUrl(value) {
  if (typeof value !== 'string') return DEFAULT_CAPTURE_URL;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return DEFAULT_CAPTURE_URL;
    }
    return parsed.href;
  } catch {
    return DEFAULT_CAPTURE_URL;
  }
}

/** Commerce sends "YYYY-MM-DD HH:MM:SS" in UTC. Normalise to ISO-8601 so stored times sort correctly. */
export function toIsoUtc(value) {
  const normalised = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value;
  const time = Date.parse(normalised);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** Returns the validated new-customer fields, or null when the event must be skipped. */
function readNewCustomer(value) {
  const { entity_id, email, created_at, updated_at } = value ?? {};
  const customerId = parseCustomerId(entity_id);
  if (!customerId || typeof email !== 'string' || !EMAIL_PATTERN.test(email)) return null;
  if (typeof created_at !== 'string' || typeof updated_at !== 'string') return null;
  const createdIso = toIsoUtc(created_at.trim());
  const updatedIso = toIsoUtc(updated_at.trim());
  if (!createdIso || !updatedIso) return null;
  const age = Date.parse(updatedIso) - Date.parse(createdIso);
  if (age < 0 || age > NEW_CUSTOMER_WINDOW_MS) return null;
  return { customerId, email, created_at, createdIso };
}

const skipped = (reason) => ({ statusCode: 200, body: { skipped: true, ...(reason && { reason }) } });

export function createMain({
  init = initialize,
  read = getConfigurationByKey,
  selector = byCodeAndLevel,
  notify = notifyWelcome,
  history = openHistory,
  indexes = ensureIndexes,
  now = () => new Date(),
  logger = console,
} = {}) {
  // Dedup depends on the unique attempt_id index, so create it before the first insert.
  // createIndex is idempotent; it runs once per warm container and again after a failure.
  let indexesReady = false;
  return async function main(params) {
    const customer = readNewCustomer(params?.data?.value);
    if (!customer) return skipped();

    let key;
    try {
      key = customerKey(params?.WELCOME_CUSTOMER_KEY_SECRET, customer.customerId);
    } catch (error) {
      logger.error({ operation: 'derive_customer_key', errorType: error?.name ?? 'Error' });
      return { statusCode: 500, body: { error: 'configuration_error' } };
    }
    // Idempotency key = the creation event itself. Identical across Commerce's double save and I/O redelivery.
    const attempt = attemptId(`${customer.customerId}:${customer.createdIso}`);

    let store;
    try {
      store = await history(params);
    } catch (error) {
      // Fail closed: without history we cannot guarantee one welcome. I/O Events will redeliver.
      logger.error({ operation: 'open_delivery_history', errorType: error?.name ?? 'Error' });
      return { statusCode: 500, body: { error: 'history_unavailable' } };
    }

    const { collection } = store;
    if (!indexesReady) {
      try {
        await indexes(collection);
        indexesReady = true;
      } catch (error) {
        // Fail closed: without the unique index two concurrent deliveries could both send.
        logger.error({ operation: 'ensure_history_indexes', errorType: error?.name ?? 'Error', statusCode: error?.httpStatusCode ?? null });
        await store.close?.();
        return { statusCode: 500, body: { error: 'history_unavailable' } };
      }
    }
    const finish = (fields) => collection.updateOne(
      { attempt_id: attempt },
      { $set: { ...fields, completed_at: now().toISOString() } },
    );

    try {
      try {
        await collection.insertOne({
          attempt_id: attempt,
          customer_key: key,
          status: STATUS.RECEIVED,
          capture_id: null,
          error_category: null,
          event_at: customer.createdIso,
          received_at: now().toISOString(),
          completed_at: null,
          retries: 0,
        });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // Same creation event seen before: retry only if the earlier attempt failed, and only if we win the claim.
        const claim = await collection.updateOne(
          { attempt_id: attempt, status: STATUS.FAILED },
          { $set: { status: STATUS.RECEIVED, error_category: null, completed_at: null }, $inc: { retries: 1 } },
        );
        if ((claim?.modifiedCount ?? 0) !== 1) return skipped('duplicate');
      }

      let baseUrl;
      try {
        await init({ schema });
        const { config } = await read('aisenseWebhookCaptureUrl', selector('global', 'global'));
        baseUrl = captureUrl(config?.value);
      } catch (error) {
        logger.error({ operation: 'read_capture_configuration', errorType: error?.name ?? 'Error' });
        await finish({ status: STATUS.FAILED, error_category: ERROR_CATEGORY.CONFIG });
        return { statusCode: 500, body: { error: 'configuration_error' } };
      }

      try {
        const { capture_id } = await notify({ baseUrl, email: customer.email, created_at: customer.created_at });
        await finish({ status: STATUS.DELIVERED, capture_id: String(capture_id), error_category: null });
        return { statusCode: 200, body: { capture_id } };
      } catch (error) {
        logger.error({ operation: 'notify_welcome', statusCode: error?.statusCode ?? null, errorType: error?.name ?? 'Error' });
        await finish({ status: STATUS.FAILED, error_category: categorizeError(error) });
        return { statusCode: 502, body: { error: 'notification_failed' } };
      }
    } catch (error) {
      logger.error({ operation: 'delivery_history', errorType: error?.name ?? 'Error', statusCode: error?.httpStatusCode ?? null });
      return { statusCode: 500, body: { error: 'history_unavailable' } };
    } finally {
      await store.close?.();
    }
  };
}

export const main = createMain();
