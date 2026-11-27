# Phase 3.6 — Production Worker Runtime Configuration

**Status:** Candidate config **PREPARED** in `wrangler.production.jsonc`. Deploy **NOT VERIFIED**.

Account (reference only): `1932ff1e31ef461c9381447e8afc936a`.

---

## Binding verification

| Binding / setting | Expected | Configured value | Status |
| --- | --- | --- | --- |
| Worker name | `kashmiriloom` | `kashmiriloom` | **PREPARED** |
| Entry | OpenNext worker | `.open-next/worker.js` | **PREPARED** |
| Assets | OpenNext assets | `.open-next/assets` → `ASSETS` | **PREPARED** |
| KV `NEXT_INC_CACHE_KV` | Prod ID | `5b589316e16948a5bf799c569671a6c5` (`kashmiriloom-inc-cache`) | **VERIFIED** ID in config (resource provisioned Phase 3.5; runtime bind **NOT VERIFIED** until deploy) |
| D1 `NEXT_TAG_CACHE_D1` | Prod ID | `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` (`kashmiriloom-tag-cache`) | Same |
| DO `NEXT_CACHE_DO_QUEUE` | `DOQueueHandler` + migration `v1` | Declared | **PREPARED**; namespace ID **placeholder until first deploy** |
| Service `WORKER_SELF_REFERENCE` | `kashmiriloom` | `kashmiriloom` | **PREPARED** |
| Service `ARGON2_HASHER` | Prod hasher name | `kashmiriloom-argon2` | **PREPARED** (Worker not deployed) |
| `compatibility_date` | Align with preview | `2025-10-08` | **PREPARED** |
| Flags | Node + strict public fetch | `nodejs_compat`, `global_fetch_strictly_public` | **PREPARED** |
| CompiledWasm | Argon2 wasm in app bundle if any | rules present | **PREPARED** |
| Observability | On, low sample | `enabled`, `head_sampling_rate: 0.05` | **PREPARED** |
| Vars | Non-secret only | `NEXTJS_ENV=production` | **PREPARED** |
| Preview guards | Must not ship | No `PREVIEW_STAGING_GUARD` / preview diag vars | **PREPARED** |
| Routes / DNS | Unchanged | Commented examples only | **PREPARED** (inactive) |
| R2 | Optional later | Commented out | Unresolved / optional |

Unresolved placeholders (explicit): **Durable Object namespace ID** (assigned on first deploy); **R2 bucket** (not provisioned); production secrets (not configured this phase).

---

## Differences from preview (`wrangler.jsonc`)

| | Preview | Production candidate |
| --- | --- | --- |
| Name | `kashmiriloom-preview` | `kashmiriloom` |
| KV | `c79badc1…` preview | `5b589316…` production |
| D1 | `f8c060d8…` preview DB | `0b8ca84c…` production |
| Argon2 service | `kashmiriloom-argon2-probe` | `kashmiriloom-argon2` |
| Self reference | `kashmiriloom-preview` | `kashmiriloom` |
| Vars | Preview diag flags | `NEXTJS_ENV=production` only |
| Observability sample | 0.05 | 0.05 |
| DO class / migration tag | Same shape | Same shape; **separate Worker namespace** |

Preview bindings were **not** copied into production.

---

## Required runtime secrets (future — not set)

Document only:

- `MONGODB_URI` (production DB)
- `ARGON2_SERVICE_SECRET` (≥32; shared with `kashmiriloom-argon2`)
- Session / auth secrets as used today on Vercel
- Razorpay / Resend / any payment and mail secrets
- Do **not** set `PREVIEW_STAGING_GUARD` on production

---

## Next.js Cache Components / PPR

- Do **not** disable Cache Components or PPR.  
- OpenNext 1.20.15 + Next 16.4.2 remain the supported pair for this candidate.  
- Tag invalidation path (`revalidateTag("catalogue","max")`) is the production-safe approach post Phase 3.3; DO queue supports async revalidation behind OpenNext.

---

## Local validation commands (non-mutating)

```bash
pnpm exec wrangler deploy --dry-run -c wrangler.production.jsonc
pnpm exec wrangler deploy --dry-run -c ./scripts/argon2-production-worker/wrangler.jsonc
pnpm cf:build
pnpm build
```

Do **not** run `wrangler deploy` without dry-run, `secret put`, or migrations apply.
