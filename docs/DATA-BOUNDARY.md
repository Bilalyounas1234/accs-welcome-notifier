# Customer Welcome Notifier: data and threat boundary

Scope: the Lab 9 CDA export, Stage workspace only (namespace `758521-customerwelcomenotif-stage`).
Reviewed against baseline commit `8bcb30d` on 2026-12-07, before any code changes.

## What the app does

1. Commerce fires `observer.customer_save_commit_after`. I/O Events delivers it through the generated
   `acp/sync_event_handler_*` wrapper to `customer-notifications/welcome-notifier` (non-web, `require-adobe-auth: false`).
2. The action skips the event unless `email` is valid and `created_at === updated_at`.
3. It reads `aisenseWebhookCaptureUrl` from App Management config (global scope). It falls back to the default
   AiSense URL if the value is not plain `https` without credentials, query or hash.
4. POST `{}` to the capture URL → `{ capture_id, update_url }`. Then POST `{ email, created_at }` to `update_url`.
5. It returns `{ capture_id }`, `{ skipped: true }`, or 500/502 with an error code.

## Must store (minimum for a deterministic workflow)

| Field | Why |
|---|---|
| event / attempt ID | idempotency: one delivery per event, safe retries |
| one-way customer key (HMAC-SHA256 of customer ID with a workspace secret) | dedupe across Commerce's double save without keeping identity |
| delivery status (`sent`, `skipped`, `failed`) | evidence and support |
| timestamp | ordering and retention |
| external `capture_id` | trace to the welcome service |

Currently the app stores **nothing**. The storage choice and design are Page 4.

## Must never store or log

- raw events or complete customer payloads
- names, email addresses, addresses, payment data
- access tokens, IMS client secrets, workspace.json content
- any customer data not needed for the welcome notification

The email may be **transmitted** to the approved welcome service only. It must never be persisted in State,
Database Storage, fixtures or logs.

## Current state vs the boundary

| Area | Finding | Status |
|---|---|---|
| Logs | Only `operation`, `statusCode`, `errorType`, `attempt`, `capture_id`. No email, no payload. | OK |
| Persistence | None. | OK (nothing to leak), but no idempotency |
| Test fixtures | Only `@example.org` addresses. | OK |
| Secrets | Only `$AIO_COMMERCE_AUTH_IMS_*` placeholders in `ext.config.yaml`. | OK |
| Outbound host | `update_url` comes from the external response and may be **any https host**. The email follows it. | **Fix**: require the same origin as the capture URL |
| Config URL | Any https host an admin sets is accepted. | **Fix/decide**: allowlist the approved welcome-service host |
| New-customer detection | `created_at === updated_at` is fragile. One Admin save produced 2 events about 1 s apart; the first was skipped only by luck of timestamps. | **Fix**: dedupe on the customer key, not timestamps |

## Invocable surface

- `customer-notifications/welcome-notifier`: non-web, invoked only by I/O Events in the namespace.
- `app-management/*`: generated, web, `require-adobe-auth: true`, `final: true`. Do not edit.

## Retry behaviour: what a retry may repeat

| Retry source | What repeats | Acceptable? |
|---|---|---|
| In-action retry (3 attempts on 502/503/504, timeouts) on `create_capture_session` | a new empty capture session | Yes, harmless |
| In-action retry on `post_welcome_notification` | the welcome POST; may be sent twice if the first succeeded but timed out | Only with idempotency |
| I/O Events redelivery after a 500/502 return | the whole flow, a **new** capture session and a second welcome | No: needs the delivery-history check first |
| Commerce double `customer_save_commit_after` | the whole flow | No: dedupe by customer key |

Rule: before notifying, look up the customer key. If it is already `sent`, return `{ skipped: true, reason: "duplicate" }`
with 200, so I/O Events does not redeliver.
