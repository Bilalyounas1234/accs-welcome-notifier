# Welcome-delivery history: storage design

## Service choice

| Need | Service | Why |
|---|---|---|
| Append-only delivery history, queryable by customer and time, unique attempt ID | **App Builder Database Storage** (`@adobe/aio-lib-db`, via the App Builder Data Services API) | Document collection with indexes and a unique constraint |
| Current app state (e.g. last run, feature flag) | App Builder **State** (`@adobe/aio-lib-state`) | Key-value with TTL; no query or uniqueness. Keep it separate from history |

Do not use State for history: it cannot enforce a unique attempt ID or list a customer's attempts by time.

## Collection `welcome_delivery_history`

| Field | Type | Notes |
|---|---|---|
| `attempt_id` | string | `sha256(event idempotency key)`. Deterministic, so a redelivered event maps to the same row |
| `customer_key` | string | `HMAC-SHA256(WELCOME_CUSTOMER_KEY_SECRET, customer entity_id)`. One-way, never the email or name |
| `status` | `received` \| `delivered` \| `failed` \| `skipped_duplicate` | |
| `capture_id` | string \| null | set only when the welcome service accepted the notification |
| `error_category` | `config` \| `upstream_4xx` \| `upstream_5xx` \| `timeout` \| `invalid_session` \| null | bounded enum, never a raw upstream response |
| `event_at` | ISO date | from the event |
| `completed_at` | ISO date \| null | set when `delivered` or `failed` |

Never stored: email, name, address, raw event, full payload, tokens.

## Indexes

```js
await history.createIndex({ attempt_id: 1 }, { unique: true });
await history.createIndex({ customer_key: 1, event_at: -1 });
```

## Idempotent flow

1. Compute `attempt_id` and `customer_key`.
2. `findOne({ customer_key, status: 'delivered' })`. If found → write nothing new and return 200 `{ skipped: true, reason: 'duplicate' }`.
   This covers Commerce's double `customer_save_commit_after` and I/O Events redelivery.
3. `insertOne({ attempt_id, status: 'received', ... })`. A unique-index conflict (`DbError`) means another delivery of the same
   event is in flight or done → return 200 skipped.
4. Notify. Then `updateOne({ attempt_id }, { $set: { status, capture_id, error_category, completed_at } })`.

## App Builder setup (Stage only)

- Developer Console → Customer Welcome Notifier → **Stage** → Add API → **App Builder Data Services** (optional: I/O Management API for activity logs).
  Then generate a new OAuth Server-to-Server token so it carries the new scopes. Download fresh credentials only after this.
- `app.config.yaml`:

  ```yaml
  application:
    runtimeManifest:
      database:
        auto-provision: true
        region: <chosen once: amer | apac | emea | aus>
  ```
- Use the same `region` in every `libDb.init({ token, region })`.
- `include-ims-credentials: true` on `welcome-notifier` and every action that opens the database.
- Provisioning happens on `aio app deploy`, not on `aio app run`/`dev` (use `aio app db provision` locally).

## Unverified (check before relying on it)

- The exact `DbError` shape for a unique-index violation (not documented). Test it against Stage.
- Whether `updateOne` accepts `{ upsert: true }` (not documented). The flow above avoids needing it.
