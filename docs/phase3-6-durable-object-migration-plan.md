# Phase 3.6 — Durable Object Migration Plan

**Status:** **PREPARED** (plan + config declarations). Migration **NOT VERIFIED** / **not executed**.

---

## What `DOQueueHandler` is

OpenNext Cloudflare (`@opennextjs/cloudflare` **1.20.15**) ships `DOQueueHandler` inside the built Worker (`.open-next/worker.js`). It is the **durable queue** for async cache revalidation:

| Concern | Behavior |
| --- | --- |
| Binding | `NEXT_CACHE_DO_QUEUE` → class `DOQueueHandler` |
| Object ID | `idFromName(msg.MessageGroupId)` per revalidation group |
| Storage | SQLite via `ctx.storage.sql` (`new_sqlite_classes`) |
| Alarms | Used to retry routes in failed state |
| Concurrency | Cap via `NEXT_CACHE_DO_QUEUE_MAX_REVALIDATION` (default 5); blocks when saturated |
| Idempotency | Dedupes on `MessageDeduplicationId`; sync table keyed by `host+url` |
| Self-fetch | Requires `WORKER_SELF_REFERENCE` service binding to HEAD-revalidate routes |

---

## Required for correctness vs OpenNext integration

| Question | Answer |
| --- | --- |
| Is DO required for production **correctness** of payments/webhooks/Mongo? | **No.** Catalogue freshness uses `revalidateTag("catalogue","max")` + KV/D1 tag/incremental cache. Payments do not depend on DO state. |
| Is DO required for OpenNext **on Cloudflare Workers** with the current queue override? | **Yes**, when the OpenNext durable-queue path is enabled (current preview/prod wrangler both bind it). Without the binding, queue send throws `IgnorableError` (“No durable object binding for cache revalidation”) and async revalidation via that path does not run. |
| Separate from Mongo / Razorpay / email | Yes |

**Verdict:** DO is an **OpenNext cache-revalidation integration requirement** on this topology, not a business-logic correctness dependency for orders or auth. Missing DO degrades **async revalidation reliability**, not payment settlement.

---

## Production vs preview isolation

| | Preview | Production (proposed) |
| --- | --- | --- |
| Worker script | `kashmiriloom-preview` | `kashmiriloom` |
| DO class name | `DOQueueHandler` | `DOQueueHandler` (same class **name**, different Worker → **separate namespace**) |
| Migration tag | `v1` (already applied on preview) | `v1` **on the production Worker** (first deploy) |
| Reuse preview DO namespace? | — | **Forbidden** |

Cloudflare scopes Durable Object namespaces to the **Worker script** that declares the class. Declaring the same class name on `kashmiriloom` does **not** reuse preview objects. No invented namespace IDs — IDs are assigned by Cloudflare at migration apply time.

---

## Declared migration (already in `wrangler.production.jsonc`)

```jsonc
"durable_objects": {
  "bindings": [{ "name": "NEXT_CACHE_DO_QUEUE", "class_name": "DOQueueHandler" }]
},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["DOQueueHandler"] }
]
```

**Do not:** rename `DOQueueHandler`, delete the class, change `tag` after apply, or copy preview namespace IDs into production.

---

## Migration sequence (future authorization only)

1. Ensure `pnpm cf:build` produces `.open-next/worker.js` exporting `DOQueueHandler`.  
2. Confirm `wrangler.production.jsonc` still has migration tag `v1` + `new_sqlite_classes: ["DOQueueHandler"]` and has **never** been deployed.  
3. Deploy Argon2 production Worker first (or in the same change window) so service binding resolves.  
4. **Exact mandatory point:** first successful  
   `pnpm exec wrangler deploy -c wrangler.production.jsonc`  
   (or OpenNext deploy wired to that config). That deploy **applies** DO migration `v1` for Worker `kashmiriloom`.  
5. Verify in dashboard: DO namespace bound to `kashmiriloom` / `DOQueueHandler`; preview unchanged.  
6. Smoke: trigger catalogue tag invalidation; confirm no queue binding errors in logs.

**Not run in Phase 3.6.**

---

## Ordering and rollback limitations

| Rule | Detail |
| --- | --- |
| Ordering | Migration tags are append-only per Worker. First prod deploy must keep tag `v1` as the initial `new_sqlite_classes` entry. |
| Rollback | You cannot “un-apply” `new_sqlite_classes` by removing the migration block. Class rename/deletion requires a **new** migration tag with careful Cloudflare rename/delete APIs — high risk; avoid. |
| Safe rollback of app code | Redeploy a prior Worker version **only if** it still exports `DOQueueHandler` under the same binding. Do not deploy a build that drops the class export while the namespace exists. |
| Preview | Never run production migrations against `wrangler.jsonc` / `kashmiriloom-preview`. |

---

## Exact point deployment becomes mandatory

| Step | Creates billable / irreversible DO state? |
| --- | --- |
| Editing `wrangler.production.jsonc` | No |
| `wrangler deployments` / dry config parse | No |
| `wrangler deploy -c wrangler.production.jsonc` | **Yes** — applies migration `v1`, creates production DO namespace |
| Any `migrations` apply without deploy | **Not supported** (Phase 3.5 finding) |

**Stop before that deploy** until separate authorization.
