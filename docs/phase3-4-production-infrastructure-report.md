# Phase 3.4 — Cloudflare production infrastructure preparation

**Date:** 2026-11-12  
**Verdict:** Configuration and documentation prepared. **No production resources created. No deploy. No DNS. Vercel remains production.**

**Preview (verified):** Worker `kashmiriloom-preview` · version `2ca585b1-20e9-414e-9c5c-bd5554338a25` (100%).  
**Preview config file:** `wrangler.jsonc` — **unchanged** in substance this phase.  
**Production candidate file:** `wrangler.production.jsonc` (placeholders only).

---

## Deliverables

| Document | Path |
| --- | --- |
| This report | `docs/phase3-4-production-infrastructure-report.md` |
| Topology | `docs/phase3-4-production-worker-topology.md` |
| Secrets inventory | `docs/phase3-4-production-secrets-inventory.md` |
| Mongo backup/restore | `docs/phase3-4-mongodb-backup-restore-runbook.md` |
| Cost estimate | `docs/phase3-4-production-cost-estimate.md` |
| Deploy / rollback | `docs/phase3-4-production-deployment-rollback.md` |
| Candidate wrangler | `wrangler.production.jsonc` |

---

## Stage A — Current infrastructure inspection

| Item | Finding |
| --- | --- |
| OpenNext | `@opennextjs/cloudflare@1.20.15`; `open-next.config.ts`: KV incremental + D1 tags + DO queue; cache interception **off** |
| Preview Worker | `kashmiriloom-preview`; compat `2025-10-08` + `nodejs_compat` + `global_fetch_strictly_public` |
| KV | Binding `NEXT_INC_CACHE_KV` → preview namespace id in `wrangler.jsonc` |
| D1 | `kashmiriloom-preview-tag-cache` |
| DO | `NEXT_CACHE_DO_QUEUE` / `DOQueueHandler` migration `v1` |
| Services | Self-ref + `ARGON2_HASHER` → `kashmiriloom-argon2-probe` |
| Scripts | `cf:build` / `cf:deploy` / `cf:upload` use default wrangler (preview) |
| R2 note | Comment in `open-next.config.ts`: prior API **10042**; still on KV |
| Dry-run | `wrangler deploy --dry-run` against preview config succeeded (bindings listed; no upload) |

Preview vs production differences: see topology doc (separate Worker/KV/D1/Argon2/DB/guard/APP_URL).

---

## Stage B — Production topology summary

- Separate Worker name `kashmiriloom`.  
- Separate `wrangler.production.jsonc` (safer than shared env — default deploy stays preview).  
- Placeholders: `REPLACE_WITH_PRODUCTION_KV_NAMESPACE_ID`, `REPLACE_WITH_PRODUCTION_D1_DATABASE_ID`.  
- Proposed Argon2 service `kashmiriloom-argon2`.  
- Domains/routes documented, **not** activated.  
- Never reuse preview KV/D1 IDs.

---

## Stage C — R2 evaluation

### Options in this OpenNext version

| Backend | Package path | Used now? |
| --- | --- | --- |
| KV incremental cache | `overrides/incremental-cache/kv-incremental-cache` | **Yes** (preview) |
| R2 incremental cache | `overrides/incremental-cache/r2-incremental-cache` | No |
| Static assets incremental | `static-assets-incremental-cache` | No (not for dynamic catalogue) |
| Regional cache helper | `regional-cache` | No |

Tag cache remains D1 (`d1-next-tag-cache`); queue remains DO.

### Comparison (application needs)

| Criterion | KV (current) | R2 (OpenNext option) |
| --- | --- | --- |
| Correctness / SWR tags | Works with `revalidateTag(..., "max")` + D1 tags on preview | Designed for larger durable objects; still needs D1/DO stack |
| Consistency | Eventual; known KV semantics | Object store consistency model; still eventual for CDN-like cache |
| Concurrency | Adequate for boutique traffic; write limits tighter | Better for large payloads / write patterns |
| Persistence | Namespace durable | Bucket durable |
| Ops complexity | Already proven on preview | Needs R2 subscription + binding + OpenNext switch + purge story |
| Cost | KV ops can get expensive on write-heavy invalidation | Storage cheap; Class A writes matter |
| Compatibility | Verified with Next 16.4.2 + OpenNext 1.20.15 on preview | Supported in adapter; **not** exercised here |

### R2 availability

**NOT VERIFIED** this phase. Historical account error **10042** (subscription not enabled) is still the last documented evidence. No dashboard confirmation was performed; no R2 API probe that could create resources.

### Recommendation

1. **Do not migrate** incremental cache in this phase.  
2. For a future **dark** Cloudflare production Worker, ship **KV incremental cache** first (same as preview) with a **dedicated** prod KV namespace.  
3. Revisit R2 only after an operator **verifies** R2 is enabled on the account (no 10042), then a separate change switches `open-next.config.ts` and adds an R2 binding.  
4. Do not claim R2 is available.

---

## Stages D–G

Covered in the dedicated deliverables (secrets, Mongo runbook, cost, deploy/rollback).

---

## Stage H — Local validation (safe)

| Check | Result | Evidence |
| --- | --- | --- |
| Preview version still `2ca585b1-…` | **PASS** | wrangler deployments list |
| `wrangler deploy --dry-run` (preview) | **PASS** | exits without upload; lists preview bindings |
| Preview/prod config isolation | **PASS** | `docs/phase3-4-config-isolation.json` |
| `pnpm exec tsc --noEmit` | **PASS** | `docs/phase3-4-tsc.txt` |
| Scoped ESLint | **PASS** | `docs/phase3-4-eslint.txt` |
| payment-cache + collection-paths tests | **PASS** | `docs/phase3-4-unit.txt` |
| `pnpm test:preview-isolation` | **PASS** | `docs/phase3-4-isolation.txt` |
| `pnpm build` | **PASS** | `docs/phase3-4-next-build.txt` |
| `pnpm cf:build` | **PASS** | `docs/phase3-4-cf-build.txt` |

**Not run:** `kv namespace create`, `d1 create`, production non-dry-run deploy, `secret put`, DNS, R2 enablement.

---

## Unresolved readiness gaps (carried forward — not resolved)

1. Paid customer-owned order history test remains unverified.  
2. Production Cloudflare secrets are not verified.  
3. R2 availability remains unverified.  
4. Production backup/restore has not been tested.  
5. Live Razorpay checkout has not been verified (code still blocks live mode).  
6. Production Cloudflare resources do not yet exist.  
7. All production-specific runtime behavior remains subject to verification.

---

## Explicitly not performed

- Creating Cloudflare production KV/D1/R2/Workers  
- Production deploy  
- DNS / route / domain changes  
- Production secret configuration  
- Production Mongo / Cloudinary / payment / email actions  
- Vercel disable or traffic switch  

**Stopped. Await explicit authorization before resource creation or production action.**
