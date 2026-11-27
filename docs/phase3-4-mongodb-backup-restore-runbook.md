# Phase 3.4 — MongoDB production backup / restore runbook

**Status:** Documentation preparation. **No production backup or restore was executed.**  
**Capabilities below that depend on Atlas UI/plan are marked NOT VERIFIED until an operator confirms them in the Atlas project.**

---

## 1. Database identity

| Env | Database name | App guard |
| --- | --- | --- |
| Production | `kashmiriloom` | No `PREVIEW_STAGING_GUARD` |
| Preview | `kashmiriloom-preview` | `PREVIEW_STAGING_GUARD=1` blocks prod DB name |

URI must include the database name in the path. Default fallback without a path name is `kashmiriloom` (`lib/mongodb.ts`).

Transactions are required for order/stock flows — Atlas **replica set** (or equivalent) only; not standalone `mongod`.

---

## 2. Isolation and least privilege

| Control | Requirement |
| --- | --- |
| Preview user | `readWrite` **only** on `kashmiriloom-preview` — see `docs/preview-atlas-db-user.md` |
| Production user | Dedicated user with `readWrite` on **`kashmiriloom` only** (no preview DB) |
| App guard | Preview refuses prod DB name when guard=`1` |
| Network | Atlas Network Access must allow Cloudflare Worker egress (often `0.0.0.0/0` on M0) — **verify in Atlas** |

Do not share one Mongo user across preview and production.

---

## 3. Connection pooling / Worker reconnect (code)

Verified in repo / tests:

- `PREVIEW_MONGO_CONNECT_OPTIONS`: `maxPoolSize: 2`, `serverSelectionTimeoutMS: 5000`, `maxIdleTimeMS: 10000`
- Topology usability checks before reuse
- Recoverable reconnect with mutex (`withDatabaseRetry` / reconnect helpers)
- `test:preview-mongo-pool` covers pool bounds and recoverable errors

These settings are used for Atlas + Workers generally; production CF should keep a small pool (M0/M10 sensitive).

---

## 4. Indexes (application schemas)

Defined in Mongoose models (created via app/`createIndexes` scripts when run explicitly — **not** automatic Worker boot seed):

- Products: unique slug/sku; category/collection/featured indexes  
- Orders: unique `publicReference`, `idempotencyKey`; sparse unique `razorpayOrderId`; customerId  
- Webhook events: unique `eventId`  
- Order notifications: unique `key`  
- Customers / sessions / password resets / admins: unique email/token fields  

**Ops:** After restore, confirm critical indexes exist (`db.orders.getIndexes()`, etc.) — procedure below.

---

## 5. Backup (operator checklist — NOT EXECUTED)

Atlas features depend on cluster tier and project settings. **NOT VERIFIED** for this project’s live cluster in this phase.

Typical Atlas options to confirm in UI:

1. **Cloud Backup / Continuous Cloud Backup** enabled for the production cluster.  
2. **Snapshot schedule** (e.g. daily) and **retention** (e.g. 7–30 days) matching business needs.  
3. **Point-in-time recovery (PITR)** availability on the tier (often paid Continuous Backup).  
4. Alerting on backup failure.

**Recommended targets (policy, not measured):**

| Metric | Recommendation |
| --- | --- |
| RPO | ≤ 24h if daily snapshots only; ≤ 1h if PITR enabled and tested |
| RTO | ≤ 4h for catalogue+orders restore to a staging verify DB, then promote |

Document actual Atlas schedule in the password manager / ops wiki after verification — do not invent enabled features.

---

## 6. Restore procedure (future authorization)

**Do not run against live `kashmiriloom` without explicit authorization.**

1. Identify snapshot or PITR timestamp (Atlas Backup UI).  
2. Restore to a **new** cluster or temporary DB name (e.g. `kashmiriloom-restore-YYYYMMDD`) — prefer not overwriting prod in-place on first attempt.  
3. Create restore-only connection string; never log password.  
4. Validate: collection counts, recent `orders`/`products`, index list, sample paid order, admin login against restore URI on a **non-production** app instance.  
5. Only then, under separate authorization: cut traffic / swap URI / or Atlas “replace” workflow per their docs.  
6. Re-point Worker/Vercel `MONGODB_URI` only after validation.  
7. Re-verify Razorpay webhook + Resend still configured for the live host.

---

## 7. Recovery validation checklist

- [ ] DB name is intended target  
- [ ] `orders`, `products`, `customers`, `webhookevents`, `ordernotifications` present  
- [ ] Unique indexes present (especially `publicReference`, `eventId`, notification `key`)  
- [ ] Stock quantities plausible vs last known ops note  
- [ ] Admin can sign in; one catalogue page renders  
- [ ] No preview URI accidentally installed on production Worker  

---

## 8. Explicitly not done this phase

- No Atlas backup triggered  
- No restore  
- No production writes  
- No verification that Continuous Backup / PITR is enabled on the live cluster  
