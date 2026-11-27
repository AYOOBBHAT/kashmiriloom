# Phase 3.4 — Production Worker topology

**Status:** Prepared configuration only — **not created, not deployed**.  
**Active production:** Vercel.  
**Preview (unchanged):** `kashmiriloom-preview` · version `2ca585b1-20e9-414e-9c5c-bd5554338a25` (verified this phase).

Candidate file: `wrangler.production.jsonc`  
Preview file (do not repoint for prod): `wrangler.jsonc`

---

## Config approach: separate file (chosen)

| Option | Pros | Cons |
| --- | --- | --- |
| **Separate `wrangler.production.jsonc`** | Default `pnpm cf:deploy` stays preview-only; hard to mix IDs; clear review | Two files to keep in sync on flags |
| Wrangler `[env.production]` in one file | Single schema | Easy to deploy wrong env; shared name mistakes |

**Decision:** Separate production file. Preview isolation is a hard requirement; accidental production deploy via habit/`cf:deploy` is higher risk than mild duplication.

---

## Preview vs proposed production

| Concern | Preview (`wrangler.jsonc`) | Production candidate |
| --- | --- | --- |
| Worker name | `kashmiriloom-preview` | `kashmiriloom` |
| workers.dev | Used for staging | Document custom domain later; keep workers.dev off canonical traffic until DNS auth |
| DB | `kashmiriloom-preview` + `PREVIEW_STAGING_GUARD=1` | `kashmiriloom` URI; **no** staging guard |
| KV | `c79badc1…` preview only | New namespace — placeholder ID in candidate file |
| D1 | `kashmiriloom-preview-tag-cache` / `f8c060d8…` | New `kashmiriloom-tag-cache` — placeholder ID |
| DO | `DOQueueHandler` migration `v1` on preview Worker | Same class name; **new** migration on production Worker |
| Argon2 | `kashmiriloom-argon2-probe` | Proposed `kashmiriloom-argon2` (create when authorized) |
| Self-ref | → preview | → `kashmiriloom` |
| Incremental cache (OpenNext) | KV (`open-next.config.ts`) | **KV interim**; R2 when subscription verified (see R2 section in main report) |
| Diagnostics vars | `PREVIEW_*` | Omit or keep off |
| Routes / DNS | workers.dev | Documented only — **not activated** |

---

## Bindings (production)

| Binding | Resource | Proposed name | Notes |
| --- | --- | --- | --- |
| `ASSETS` | Assets | `.open-next/assets` | After `pnpm cf:build` |
| `NEXT_INC_CACHE_KV` | KV | `kashmiriloom-inc-cache` | Never reuse preview ID |
| `NEXT_TAG_CACHE_D1` | D1 | `kashmiriloom-tag-cache` | Never reuse preview ID |
| `NEXT_CACHE_DO_QUEUE` | DO | class `DOQueueHandler` | Migration tag `v1` on first prod deploy |
| `WORKER_SELF_REFERENCE` | Service | `kashmiriloom` | Required by OpenNext |
| `ARGON2_HASHER` | Service | `kashmiriloom-argon2` | Dedicated prod hasher preferred |
| (future) `NEXT_INC_CACHE_R2` | R2 | `kashmiriloom-inc-cache` | Only if R2 available + OpenNext switched |

Compatibility: `nodejs_compat`, `global_fetch_strictly_public`, date `2025-10-08` (match preview until smoke justifies bump).  
Observability: enabled, `head_sampling_rate: 0.05`.  
Wasm rule: `CompiledWasm` for Argon2 edge modules.

---

## Domain / routes (documented, not activated)

1. Keep canonical hostname on **Vercel**.  
2. When authorized: attach custom domain to Worker `kashmiriloom` in Cloudflare dashboard **or** add `routes` to `wrangler.production.jsonc`.  
3. Point Razorpay webhook + Google OAuth + `APP_URL` at the hostname that actually serves traffic.  
4. Do not switch DNS until a separate cutover authorization.

---

## OpenNext / Next.js

- Keep `cacheComponents` + `partialPrefetching` (`next.config.ts`).  
- Keep `enableCacheInterception: false` (PPR stream).  
- Keep tag-only catalogue invalidation (`revalidateTag("catalogue", "max")`).  
- Do not change `open-next.config.ts` in this phase (still KV incremental cache).

---

## Future-authorization creation commands (do not run now)

```bash
# FUTURE AUTH — creates billable/account resources
pnpm exec wrangler kv namespace create kashmiriloom-inc-cache
pnpm exec wrangler d1 create kashmiriloom-tag-cache
# Then paste IDs into wrangler.production.jsonc placeholders.
# Argon2 Worker: copy scripts/argon2-isolated-worker with name kashmiriloom-argon2
# pnpm exec wrangler deploy -c <argon2-prod-wrangler.jsonc>
```
