const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 10000;

export class CaptureError extends Error {
  constructor(operation, statusCode, cause) {
    super(`AiSense ${operation} failed`, { cause });
    this.name = 'CaptureError';
    this.operation = operation;
    this.statusCode = statusCode;
  }
}

function transient(error) {
  return TRANSIENT_STATUSES.has(error?.statusCode) ||
    ['ETIMEDOUT', 'ECONNRESET', 'TimeoutError', 'AbortError'].includes(error?.code ?? error?.name) ||
    (error?.cause && transient(error.cause));
}

async function postWithRetry(url, body, operation, captureId, { fetchImpl, sleep, logger }) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new CaptureError(operation, response.status);
      return response;
    } catch (error) {
      const statusCode = error?.statusCode ?? null;
      logger.warn({ operation, capture_id: captureId, statusCode, attempt, errorType: error?.name ?? 'Error' });
      if (attempt === MAX_ATTEMPTS || !transient(error)) {
        throw new CaptureError(operation, statusCode, error);
      }
      await sleep(Math.min(1000, 100 * (2 ** (attempt - 1))));
    }
  }
}

export async function notifyWelcome({ baseUrl, email, created_at }, options = {}) {
  const dependencies = {
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    logger: options.logger ?? console,
  };
  let captureId = null;
  try {
    const sessionResponse = await postWithRetry(baseUrl, {}, 'create_capture_session', null, dependencies);
    let session;
    try {
      session = await sessionResponse.json();
    } catch (error) {
      throw new CaptureError('parse_capture_session', null, error);
    }
    captureId = session?.capture_id;
    let updateUrl;
    try {
      updateUrl = new URL(session?.update_url);
    } catch (error) {
      throw new CaptureError('validate_capture_session', null, error);
    }
    // The email follows update_url, so it must stay on the approved capture service's origin.
    if ((typeof captureId !== 'string' && typeof captureId !== 'number') || !String(captureId) ||
        updateUrl.protocol !== 'https:' || updateUrl.username || updateUrl.password ||
        updateUrl.origin !== new URL(baseUrl).origin) {
      throw new CaptureError('validate_capture_session', null);
    }
    await postWithRetry(updateUrl.href, { email, created_at }, 'post_welcome_notification', captureId, dependencies);
    return { capture_id: captureId };
  } catch (error) {
    dependencies.logger.error({ operation: error?.operation ?? 'notify_welcome', capture_id: captureId, statusCode: error?.statusCode ?? null, errorType: error?.name ?? 'Error' });
    throw error;
  }
}
