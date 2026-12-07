/** One delivery attempt as returned by customer-notifications/delivery-history. No PII by design. */
export type DeliveryAttempt = {
  attempt_id: string | null;
  status: "received" | "delivered" | "failed" | null;
  capture_id: string | null;
  error_category: string | null;
  event_at: string | null;
  completed_at: string | null;
};

export type HistoryResult =
  | { kind: "attempts"; attempts: DeliveryAttempt[] }
  | { kind: "empty" }
  | { kind: "error"; message: string };

const ACTION_PATH = "/api/v1/web/customer-notifications/delivery-history";
const STATIC_HOST_SUFFIX = ".adobeio-static.net";
const RUNTIME_HOST_SUFFIX = ".adobeioruntime.net";

/** Same rule as the server: a positive integer entity ID, up to 10 digits. */
export function isValidCustomerId(value: string): boolean {
  return /^[1-9]\d{0,9}$/.test(value.trim());
}

/**
 * The web app is served from <namespace>.adobeio-static.net; web actions live on
 * <namespace>.adobeioruntime.net. Derive one from the other so Stage never calls another workspace.
 */
export function historyActionUrl(hostname: string): string | null {
  if (!hostname.endsWith(STATIC_HOST_SUFFIX)) return null;
  const namespace = hostname.slice(0, -STATIC_HOST_SUFFIX.length);
  if (!/^[a-z0-9-]+$/.test(namespace)) return null;
  return `https://${namespace}${RUNTIME_HOST_SUFFIX}${ACTION_PATH}`;
}

export async function fetchHistory(
  customerId: string,
  ims: { imsToken: string; imsOrgId: string },
  { hostname = window.location.hostname, fetchImpl = fetch }: { hostname?: string; fetchImpl?: typeof fetch } = {},
): Promise<HistoryResult> {
  const id = customerId.trim();
  if (!isValidCustomerId(id)) return { kind: "error", message: "Enter a numeric customer ID." };
  const base = historyActionUrl(hostname);
  if (!base) return { kind: "error", message: "History service is not available from this host." };

  try {
    const url = new URL(base);
    url.searchParams.set("customer_id", id);
    const response = await fetchImpl(url.href, {
      headers: { Authorization: `Bearer ${ims.imsToken}`, "x-gw-ims-org-id": ims.imsOrgId },
    });
    if (response.status === 400) return { kind: "error", message: "Enter a numeric customer ID." };
    if (!response.ok) return { kind: "error", message: `History could not be loaded (HTTP ${response.status}).` };
    const body = (await response.json()) as { attempts?: DeliveryAttempt[] };
    const attempts = Array.isArray(body.attempts) ? body.attempts : [];
    return attempts.length === 0 ? { kind: "empty" } : { kind: "attempts", attempts };
  } catch {
    return { kind: "error", message: "History could not be loaded. Check your connection and try again." };
  }
}
