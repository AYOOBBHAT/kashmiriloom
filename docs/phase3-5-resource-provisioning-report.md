# Phase 3.5 — Production Cloudflare resource provisioning

**Date:** 2026-11-12  
**Account:** Kashmiriloom@gmail.com's Account · `1932ff1e31ef461c9381447e8afc936a`  
**Auth identity:** OAuth (`wrangler whoami`) · email `kashmiriloom@gmail.com`  
**Status:** Independent KV + D1 created and verified. **No Worker deploy. No secrets. No DNS.**

---

## Preflight

| Check | Result |
| --- | --- |
| Topology names | KV `kashmiriloom-inc-cache`, D1 `kashmiriloom-tag-cache`, binding `NEXT_INC_CACHE_KV` / `NEXT_TAG_CACHE_D1` |
| Existing KV before create | Only `kashmiriloom-preview-inc-cache` (`c79badc1…`) |
| Existing D1 before create | Only `kashmiriloom-preview-tag-cache` (`f8c060d8…`) |
| Production Worker `kashmiriloom` | **Does not exist** (API 10007 on deployments list) |
| Preview `wrangler.jsonc` | Untouched |

No duplicate production names existed. Preview IDs were not reused.

---

## Resources created

### 1. Production KV — incremental cache

| Field | Value |
| --- | --- |
| Exact name (title) | `kashmiriloom-inc-cache` |
| Actual ID | `5b589316e16948a5bf799c569671a6c5` |
| Binding (candidate) | `NEXT_INC_CACHE_KV` |
| Account | `1932ff1e31ef461c9381447e8afc936a` |
| Creation | `wrangler kv namespace create kashmiriloom-inc-cache` → Success |
| Verification | `wrangler kv namespace list` includes this id/title alongside preview |
| Billing | Workers KV namespace; usage billed per Workers KV pricing (reads/writes/storage). Empty namespace ≈ negligible until traffic. |

### 2. Production D1 — tag cache

| Field | Value |
| --- | --- |
| Exact name | `kashmiriloom-tag-cache` |
| Actual ID (uuid) | `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` |
| Binding (candidate) | `NEXT_TAG_CACHE_D1` |
| Region (create output) | APAC |
| Account | `1932ff1e31ef461c9381447e8afc936a` |
| Creation | `wrangler d1 create kashmiriloom-tag-cache` → Success |
| Verification | `wrangler d1 list` shows uuid, `num_tables: 0`, `file_size: 8192` |
| Billing | D1 database on account; may incur per-database fee above included count + storage/ops per Cloudflare D1 pricing. Empty DB is minimal. |

### 3. Other KV namespaces

**Not created.** Topology documents only one production KV purpose (incremental cache). No second KV was specified.

---

## Resources not created (and why)

| Resource | Why |
| --- | --- |
| Durable Object namespace / migration `v1` (`DOQueueHandler`) | Requires binding a class on a **deployed** Worker script. Creating/applying DO migrations without `wrangler deploy` is not supported. **Stopped for separate deploy authorization.** |
| Worker `kashmiriloom` | Deploy not authorized this phase |
| Argon2 Worker `kashmiriloom-argon2` | Deploy not authorized |
| R2 | Availability still unverified; not approved this phase |
| Secrets / DNS / routes | Not authorized |

**Exact DO prerequisite for later approval:** first authorized `wrangler deploy -c wrangler.production.jsonc` (or equivalent) so migration tag `v1` / `new_sqlite_classes: ["DOQueueHandler"]` can apply on Worker `kashmiriloom`.

---

## Configuration changes

Updated **`wrangler.production.jsonc` only**:

- KV id → `5b589316e16948a5bf799c569671a6c5`
- D1 id → `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`

Unresolved / still placeholders conceptually:

- Service `kashmiriloom-argon2` (Worker not created)
- DO migration not applied (no Worker)
- R2 binding remains commented
- Routes/domains not activated

**`wrangler.jsonc` (preview) unchanged.**

Isolation evidence: `docs/phase3-5-config-isolation.json` — prod IDs present; preview IDs not mixed into the opposite file.

---

## Billing implications

- Two new account resources: 1 KV namespace + 1 D1 database.  
- No Worker script uploaded → no production request traffic from this phase.  
- Costs are usage/plan-based (see Phase 3.4 cost estimate); empty resources should remain near the Workers Paid baseline, subject to Cloudflare’s D1 per-database fees. **Not an invoice.**

---

## Remaining deployment prerequisites

1. Separate authorization to **deploy** Worker `kashmiriloom` (applies DO migration).  
2. Create/deploy Argon2 Worker `kashmiriloom-argon2` and bind.  
3. Configure production secrets (inventory Phase 3.4) — not done.  
4. Confirm live Razorpay / paid history / Mongo backup gates as needed.  
5. DNS/cutover only under later authorization; Vercel stays production.

---

## Explicitly not performed

- `wrangler deploy` / `pnpm cf:deploy`  
- Secret configuration  
- DNS / domain / route changes  
- Mongo / payments / emails  
- Vercel changes  
- R2 enablement  

**Stopped.** Await further authorization.
