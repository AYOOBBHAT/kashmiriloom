# Phase 3.4 — Production cost and resource planning

**Status:** Planning only — **no resources created**.  
**Pricing source:** Cloudflare public docs (Workers / KV / D1 / Durable Objects / R2), retrieved 2026-11-12.  
**All dollar figures are published list prices / plan minima — not invoices, not negotiated rates, not measured usage.**

References:

- https://developers.cloudflare.com/workers/platform/pricing/  
- https://developers.cloudflare.com/kv/platform/pricing/  
- https://developers.cloudflare.com/durable-objects/platform/pricing/  
- https://developers.cloudflare.com/r2/pricing/  

Atlas / Upstash / Resend / Razorpay / Cloudinary / Vercel costs are **out of band** (existing vendors); not priced here.

---

## Resource inventory

| Resource | Purpose | Proposed name | Env | Config | Dependencies | Cost notes (estimated) | Create (FUTURE AUTH) | Verify (FUTURE AUTH) | Rollback / delete |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Workers Paid plan | Required for DO/KV scale | account plan | Account | Paid | — | **~$5/mo minimum** Workers Paid (includes allotments) | Dashboard upgrade | Dashboard plan page | Downgrade only after deleting incompatible resources |
| Worker | OpenNext app | `kashmiriloom` | Prod | `wrangler.production.jsonc` | KV, D1, DO, Argon2, build | Requests + CPU beyond included; see Workers pricing | `wrangler deploy -c wrangler.production.jsonc` | `wrangler deployments list --name kashmiriloom` | Version rollback; delete Worker last |
| KV namespace | Incremental cache | `kashmiriloom-inc-cache` | Prod | binding `NEXT_INC_CACHE_KV` | Worker | Included 10M reads / 1M writes / 1GB; overage **$0.50/M reads**, **$5/M writes**, **$0.50/GB-mo** | `wrangler kv namespace create kashmiriloom-inc-cache` | `wrangler kv namespace list` | Delete namespace after unbinding |
| D1 database | Tag cache | `kashmiriloom-tag-cache` | Prod | binding `NEXT_TAG_CACHE_D1` | Worker | Paid includes large row allotments; **+$0.10/mo per DB** above included count; storage **$0.75/GB-mo** after 5GB | `wrangler d1 create kashmiriloom-tag-cache` | `wrangler d1 list` | `wrangler d1 delete …` after unbind |
| Durable Object | Cache queue `DOQueueHandler` | class on prod Worker | Prod | migration `v1` | Workers Paid | Requests + duration; SQLite storage billing noted in CF docs from Jan 2026 | First deploy applies migration | Dashboard DO / logs | Remove binding + migrate carefully |
| Argon2 Worker | Password hash/verify | `kashmiriloom-argon2` | Prod | service binding | Wasm rule, shared secret | Extra Worker requests (low volume vs storefront) | Deploy from argon2 wrangler copy | Binding smoke `/api` or login | Delete after rebinding |
| R2 bucket (optional) | Future incremental cache | `kashmiriloom-inc-cache` | Prod | only if R2 available | OpenNext r2 override | Storage **$0.015/GB-mo**; Class A/B ops; free tier 10GB / 1M A / 10M B | Dashboard / `wrangler r2 bucket create` | `wrangler r2 bucket list` | Empty + delete bucket |
| Observability | Logs | Workers Logs | Prod | `head_sampling_rate: 0.05` | Worker | Log volume may incur Workers Logs charges depending on plan — **verify account** | Enable in wrangler (already in candidate) | Dashboard Logs | Lower sampling / disable |
| Preview stack | Staging | `kashmiriloom-preview` + probe | Preview | `wrangler.jsonc` | Existing | Already operating; keep isolated | — | deployments list | Do not delete for prod prep |

---

## Rough monthly ballpark (non-binding)

Assuming Workers Paid already (or required for DO):

| Scenario | Comment |
| --- | --- |
| Dark prod Worker + KV + D1 + Argon2, near-zero traffic | Likely near **Workers Paid minimum (~$5)** plus D1 DB fee if over included DB count; actual bill **NOT VERIFIED** |
| Cutover with catalogue traffic | KV read-heavy; watch KV read overages; D1 tag ops usually modest |
| + R2 incremental cache | Adds R2 storage/ops; often still small at boutique scale |

**Do not treat this as a quote.** Pull Cloudflare and Atlas invoices after resources exist.

---

## Explicitly not created

No KV, D1, R2, Worker, or plan changes were performed in Phase 3.4.
