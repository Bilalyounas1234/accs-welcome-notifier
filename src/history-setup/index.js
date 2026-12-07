import { ensureIndexes, openHistory } from '../commerce-extensibility-1/actions/lib/delivery-history.js';

/**
 * One-off setup: creates the delivery-history indexes. Safe to run again (createIndex is idempotent).
 * Non-web; invoke after the first Stage deploy:
 *   aio runtime action invoke welcome-history-setup/create-indexes --result
 */
export async function main(params) {
  let store;
  try {
    store = await openHistory(params);
    await ensureIndexes(store.collection);
    return { statusCode: 200, body: { indexes: 'ready' } };
  } catch (error) {
    console.error({ operation: 'create_history_indexes', errorType: error?.name ?? 'Error', statusCode: error?.httpStatusCode ?? null });
    return { statusCode: 500, body: { error: 'index_setup_failed' } };
  } finally {
    await store?.close?.();
  }
}
