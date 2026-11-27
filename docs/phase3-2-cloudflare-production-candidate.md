# Phase 3.2 — Cloudflare production candidate (NOT DEPLOYED)

**Status:** Draft preparation only. **Do not execute** until separately authorized.  
**Active production:** Vercel (unchanged).  
**Preview:** Worker `kashmiriloom-preview` · version `2ca585b1-20e9-414e-9c5c-bd5554338a25` (as of audit).

## Proposed Worker topology

| Resource | Preview (current) | Production candidate |
| --- | --- | --- |
| Worker name | `kashmiriloom-preview` | `kashmiriloom` (or `kashmiriloom-web`) |
| Entry | `.open-next/worker.js` | same after `pnpm cf:build` |
| Compatibility | `nodejs_compat`, `global_fetch_strictly_public`, date `2025-10-08` | same flags; consider newer `compatibility_date` after smoke |
| Incremental cache | KV `NEXT_INC_CACHE_KV` | **R2 preferred** once account R2 is enabled (see `open-next.config.ts` note); KV acceptable interim with capacity plan |
| Tag cache | D1 `NEXT_TAG_CACHE_D1` / `kashmiriloom-preview-tag-cache` | New D1 DB e.g. `kashmiriloom-tag-cache` (do not share preview D1) |
| Queue | DO `NEXT_CACHE_DO_QUEUE` / `DOQueueHandler` | Separate DO migration on production Worker |
| Argon2 | Service binding `ARGON2_HASHER` → `kashmiriloom-argon2-probe` | Same probe Worker **or** dedicated production Argon2 Worker; shared secret via Wrangler secret |
| Self-reference | `WORKER_SELF_REFERENCE` → preview | Bind to production Worker name |
| Assets | `.open-next/assets` / `ASSETS` | same pattern |

## Proposed `wrangler` shape (candidate — not applied)

```jsonc
{
  "name": "kashmiriloom",
  "main": ".open-next/worker.js",
  "compatibility_date": "2025-10-08",
  "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
  "rules": [{ "type": "CompiledWasm", "globs": ["**/*.wasm"], "fallthrough": true }],
  "assets": { "directory": ".open-next/assets", "binding": "ASSETS" },
  "observability": { "enabled": true, "head_sampling_rate": 0.05 },
  "services": [
    { "binding": "WORKER_SELF_REFERENCE", "service": "kashmiriloom" },
    { "binding": "ARGON2_HASHER", "service": "kashmiriloom-argon2-probe" }
  ],
  "kv_namespaces": [
    { "binding": "NEXT_INC_CACHE_KV", "id": "<CREATE_PRODUCTION_KV_ID>" }
  ],
  "d1_databases": [
    {
      "binding": "NEXT_TAG_CACHE_D1",
      "database_name": "kashmiriloom-tag-cache",
      "database_id": "<CREATE_PRODUCTION_D1_ID>"
    }
  ],
  "durable_objects": {
    "bindings": [{ "name": "NEXT_CACHE_DO_QUEUE", "class_name": "DOQueueHandler" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["DOQueueHandler"] }]
}
```

Do **not** copy preview KV/D1 IDs into production.

## Secrets / vars to set on production Worker (names only)

Wrangler secrets (examples): `MONGODB_URI`, `ADMIN_SESSION_SECRET`, `ARGON2_SERVICE_SECRET`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RESEND_API_KEY`, `GOOGLE_CLIENT_SECRET`, `UPSTASH_REDIS_REST_TOKEN`, `CLOUDINARY_API_SECRET`.

Non-secret vars / dashboard: `APP_URL` (canonical https origin), `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `EMAIL_FROM`, `UPSTASH_REDIS_REST_URL`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `GOOGLE_CLIENT_ID`, `NEXTJS_ENV=production`.

**Do not** set `PREVIEW_STAGING_GUARD=1` on production.  
**Do not** point `MONGODB_URI` at `kashmiriloom-preview`.  
**Do not** reuse preview `RATE_LIMIT_KEY_PREFIX` if sharing Upstash with preview (use empty or a production-only prefix).

## Build / deploy commands (authorized later)

```bash
pnpm cf:build
# Review .open-next/worker.js and patches
pnpm exec wrangler deploy -c <production-wrangler.jsonc>
# Or: opennextjs-cloudflare deploy once wrangler name/bindings point at production
```

Rollback: redeploy prior Worker version via `wrangler deployments` / Cloudflare dashboard version rollback; keep Vercel serving the canonical domain until DNS cutover is separately approved.

## Explicitly not run

- `wrangler deploy` to any production Worker name
- DNS / route / custom domain attachment
- R2 subscription purchase
- Secret value rotation or upload
