import { initialize, getConfigurationByKey, byCodeAndLevel } from '@adobe/aio-commerce-lib-config';
import schema from '../../../commerce-configuration-1/.generated/configuration-schema.json' with { type: 'json' };
import { notifyWelcome } from './aisense-client.js';

export const DEFAULT_CAPTURE_URL = 'https://aisenseapi.com/services/v1/webhook_capture';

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

export function createMain({ init = initialize, read = getConfigurationByKey, selector = byCodeAndLevel, notify = notifyWelcome, logger = console } = {}) {
  return async function main(params) {
    const value = params?.data?.value;
    const { email, created_at, updated_at } = value ?? {};
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof created_at !== 'string' || !created_at.trim() || Number.isNaN(Date.parse(created_at)) ||
        typeof updated_at !== 'string' || created_at !== updated_at) {
      return { statusCode: 200, body: { skipped: true } };
    }

    let baseUrl;
    try {
      await init({ schema });
      const { config } = await read('aisenseWebhookCaptureUrl', selector('global', 'global'));
      baseUrl = captureUrl(config?.value);
    } catch (error) {
      logger.error({ operation: 'read_capture_configuration', errorType: error?.name ?? 'Error' });
      return { statusCode: 500, body: { error: 'configuration_error' } };
    }

    try {
      const { capture_id } = await notify({ baseUrl, email, created_at });
      return { statusCode: 200, body: { capture_id } };
    } catch (error) {
      logger.error({ operation: 'notify_welcome', statusCode: error?.statusCode ?? null, errorType: error?.name ?? 'Error' });
      return { statusCode: 502, body: { error: 'notification_failed' } };
    }
  };
}

export const main = createMain();
