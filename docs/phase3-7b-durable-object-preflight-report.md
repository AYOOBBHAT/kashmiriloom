# Phase 3.7B — Production Durable Object Migration Preflight

**Phase type:** Read-only preflight.  
**Outcome:** Configuration and remote topology checked; migration **not** applied; nothing deployed.

**Statuses used:** VERIFIED | PREPARED | NOT VERIFIED | BLOCKED | NOT APPLICABLE

---

## 1. Migration configuration inspected

| Source | Finding | Status |
| --- | --- | --- |
| `wrangler.production.jsonc` | `migrations: [{ tag: "v1", new_sqlite_classes: ["DOQueueHandler"] }]`; binding `NEXT_CACHE_DO_QUEUE` → `DOQueueHandler` | **VERIFIED** (file inspection) |
| `wrangler.jsonc` (preview) | Same class name + tag `v1` on Worker `kashmiriloom-preview` | **VERIFIED** (file inspection) |
| `open-next.config.ts` | `queue: doQueue` (OpenNext DO queue override) | **VERIFIED** |
| `.open-next/worker.js` | `export { DOQueueHandler } from "./.build/durable-objects/queue.js"` | **VERIFIED** |
| `.open-next/.build/durable-objects/queue.js` | Extends `DurableObject`; uses `ctx.storage.sql` | **VERIFIED** |
| `package.json` `cf:deploy` | Builds then `opennextjs-cloudflare deploy` → default **preview** `wrangler.jsonc` | **VERIFIED** (must not use for prod) |
| Cloudflare DO migration docs | Migrations apply via `wrangler deploy`; not via `versions upload` alone | **VERIFIED** (docs) |

### Exact class and migration tag

| Item | Value | Status |
| --- | --- | --- |
| Class name | `DOQueueHandler` | **VERIFIED** |
| Migration tag | `v1` | **VERIFIED** |
| Storage backend | **SQLite-backed** (`new_sqlite_classes` + `ctx.storage.sql`) | **VERIFIED** |
| Migration type | **New class creation** (first SQLite class on production Worker) | **VERIFIED** |
| Rename / delete / KV→SQLite convert | Not present | **NOT APPLICABLE** |

### Conflict / history

| Question | Answer | Status |
| --- | --- | --- |
| Conflict with preview migration history? | **No.** Preview `v1` lives on script `kashmiriloom-preview`. Production `v1` would be the first tag on a **different** script (`kashmiriloom`). Same tag string is normal per Worker. | **VERIFIED** (CF namespace = Worker script) |
| Production DO namespace / migration history exists? | **No.** API: Worker `kashmiriloom` does not exist (`code: 10007`). No production DO history to invent or reuse. | **VERIFIED** (remote API) |
| Must deploy Worker to apply migration? | **Yes.** Cloudflare: edit wrangler migrations → `wrangler deploy`. No migration-only API without deploying the script that exports the class. | **VERIFIED** (docs + prior Phase 3.5/3.6) |

---

## 2. Production topology verification

| Item | Expected | Evidence | Status |
| --- | --- | --- | --- |
| Worker name | `kashmiriloom` | `wrangler.production.jsonc` `"name"`; remote absent | **VERIFIED** config; Worker **NOT VERIFIED** live (correctly absent) |
| KV | `5b589316e16948a5bf799c569671a6c5` (`kashmiriloom-inc-cache`) | Config + `wrangler kv namespace list` | **VERIFIED** |
| D1 | `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` (`kashmiriloom-tag-cache`) | Config + `wrangler d1 list` | **VERIFIED** |
| DO binding | `NEXT_CACHE_DO_QUEUE` | Config + dry-run bindings list | **VERIFIED** (declaration) |
| DO class | `DOQueueHandler` | Config + OpenNext export | **VERIFIED** |
| Argon2 service | `kashmiriloom-argon2` | Config; remote current version `f47eb319-47c8-4059-830e-15c8fc1d8b8b` | **VERIFIED** |
| Self reference | `kashmiriloom` | Config | **PREPARED** (resolves after Worker exists) |
| Compat date / flags | `2025-10-08`; `nodejs_compat`, `global_fetch_strictly_public` | Config | **VERIFIED** |
| Entry / assets | `.open-next/worker.js`; `.open-next/assets` → `ASSETS` | Config + dry-run asset read | **VERIFIED** |
| Vars | `NEXTJS_ENV=production` only (no preview guards) | Config | **VERIFIED** |
| Routes / DNS in config | Commented examples only | Config | **VERIFIED** (inactive) |
| Secrets on `kashmiriloom` | Required for app auth/DB later | Not configured this phase | **NOT VERIFIED** (intentionally unset) |
| `workers_dev` | Not set in production config | Wrangler default is typically **true** | **PREPARED** risk — first deploy may expose `*.workers.dev` unless set `false` or routes-only |

### Production / preview isolation

| Check | Status |
| --- | --- |
| Prod config does **not** use preview KV `c79badc1…` | **VERIFIED** |
| Prod config does **not** use preview D1 `f8c060d8…` | **VERIFIED** |
| Prod Argon2 → `kashmiriloom-argon2` (not probe) | **VERIFIED** |
| Preview Worker left unchanged this phase | **VERIFIED** (list only; latest still `8d537c95-…` secret-change) |

---

## 3. Exact deployment command (NOT EXECUTED)

```bash
pnpm exec wrangler deploy -c wrangler.production.jsonc
```

Prerequisite (if `.open-next` stale): `pnpm cf:build` (local build only; does not deploy).

| Detail | Value |
| --- | --- |
| Config file | `wrangler.production.jsonc` |
| Worker script uploaded | `.open-next/worker.js` (full OpenNext Cloudflare bundle) |
| DO class / tag applied | `DOQueueHandler` / migration tag `v1` (`new_sqlite_classes`) |
| **Also creates main Worker `kashmiriloom`?** | **Yes** |
| **Also publishes application code?** | **Yes — this is a main application deployment, not migration-only** |
| Affect custom DNS / routes? | **No** if config stays without `routes` (current state). May still enable default **workers.dev** hostname. |
| Other pending migrations in config? | **No** — only `v1` |
| Do **not** use | `pnpm cf:deploy` (targets preview `wrangler.jsonc`) |

### Complete effects of that command

| Effect | Occurs? |
| --- | --- |
| Create Worker script `kashmiriloom` | Yes |
| Upload OpenNext app + assets | Yes |
| Apply DO migration `v1` / create production DO namespace for `DOQueueHandler` | Yes |
| Bind prod KV + D1 (existing IDs; no new KV/D1 create) | Yes |
| Bind service `ARGON2_HASHER` → existing `kashmiriloom-argon2` | Yes |
| Bind `WORKER_SELF_REFERENCE` → `kashmiriloom` | Yes |
| Configure production secrets | **No** (separate `secret put`) |
| Change preview Worker / probe | No |
| Change Vercel | No |
| Apply DO on preview | No |

### Resource / billing implications

| Item | Implication | Status |
| --- | --- | --- |
| Workers script + requests | New production Worker billable when traffic hits it | **PREPARED** |
| Durable Objects | Namespace created on migrate; SQLite storage + request/duration billing when objects used (OpenNext queue) | **PREPARED** |
| KV / D1 | Existing resources rebound; no new namespace/DB create from this deploy | **VERIFIED** IDs exist |
| Argon2 Worker | Already deployed; binding only | **VERIFIED** |

---

## 4. Migration reversibility and rollback risks

| Topic | Assessment | Status |
| --- | --- | --- |
| Is `v1` / `new_sqlite_classes` reversible by removing the migration block? | **No.** Tags are append-only; once applied they must remain in future deploys. | **VERIFIED** (CF docs) |
| Mid-deploy failure | Deploy + lifecycle migration are atomic for DO lifecycle; partial app traffic without applied class is not a supported “migration-only half state.” Treat failed deploy as needing a clean successful `wrangler deploy` retry. | **PREPARED** (docs semantics) |
| Namespace reuse / delete | Production namespace would be new (Worker currently absent). Deleting a class later needs a **new** migration (`deleted_classes` / rename flows) — high risk; not a soft undo. | **PREPARED** |
| Does Worker code rollback reverse the migration? | **No.** Rollbacks cannot target versions **before** a DO lifecycle change. Rolling back app code does not un-apply `v1`. | **VERIFIED** (CF rollback + DO gradual-deploy docs) |
| Second migration for rollback? | Yes, only via a **new** explicit delete/rename migration if abandoning the class — not recommended. | **PREPARED** |
| Essential to OpenNext cache-queue? | **Yes** for current `queue: doQueue` topology. Not essential to payment/Mongo correctness. | **VERIFIED** (OpenNext config + DOQueueHandler behavior) |
| Binding without applied migration | Runtime calls to the class fail until `v1` is applied by deploy. | **VERIFIED** (CF model) |
| Verification without deploying | Config/export/dry-run/API absence checks only. Live DO namespace ID / queue behavior **NOT VERIFIED** until deploy. | **VERIFIED** limitation |

---

## 5. Non-mutating validation results

| Check | Result | Status |
| --- | --- | --- |
| Config inspection | Pass | **VERIFIED** |
| Remote: `kashmiriloom` absent | API 10007 | **VERIFIED** |
| Remote: Argon2 @ `f47eb319-…` | Deployments list | **VERIFIED** |
| Remote: prod KV/D1 IDs exist | kv/d1 list | **VERIFIED** |
| `wrangler deploy --dry-run -c wrangler.production.jsonc` | Exit 0; bindings show DO/KV/D1/Argon2; `--dry-run: exiting now` | **VERIFIED** |
| `tsc --noEmit` | Pass | **VERIFIED** |
| Scoped ESLint (`open-next.config.ts`, password-params) | Pass | **VERIFIED** |
| `test:preview-isolation` | 2/2 pass | **VERIFIED** |
| Live DO migration apply | Not run | **NOT VERIFIED** |
| Live production DO namespace ID | Does not exist yet | **NOT VERIFIED** |

---

## 6. Remaining unknowns

1. Whether first prod deploy should set `"workers_dev": false` before authorization (recommended to avoid unintended public hostname; **not changed** this phase).  
2. Production secrets still unset on `kashmiriloom` — app deploy would not be fully functional for auth/DB until configured.  
3. Exact DO namespace UUID (assigned only at apply time — not invented).  
4. Runtime queue behavior under production traffic (requires deploy + smoke).  
5. R2 incremental cache still optional / not in this config.

---

## 7. Explicit confirmation

**No deployment occurred.**  
**No Durable Object migration was applied.**  
**No production infrastructure was changed.**  
**No secrets were configured or rotated.**  
**Preview was not modified.**

---

## Verdict summary

| Gate | Result |
| --- | --- |
| Config ready | **PREPARED** / topology **VERIFIED** |
| Migration-only path exists | **NOT APPLICABLE** — none; full app deploy required |
| Blockers to authorized first prod deploy | None for DO/KV/D1/Argon2 bindings; secrets + workers.dev policy remain open decisions |
| Overall | **READY FOR AUTHORIZATION** of the **main application deploy** that includes DO `v1` — not a migration-only change |
