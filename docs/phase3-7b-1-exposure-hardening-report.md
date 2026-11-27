# Phase 3.7B.1 — Cloudflare Production Worker Exposure Hardening

**Phase type:** Local configuration hardening + read-only validation.  
**Deploy / migration / secrets / DNS:** none performed.

Statuses: **PASS** | **FAIL** | **NOT VERIFIED** | **NOT APPLICABLE**

---

## 1. Original exposure configuration (Stage A)

Inspected `wrangler.production.jsonc` before change:

| Setting | Pre-hardening value | Risk |
| --- | --- | --- |
| `workers_dev` | **Absent** (Wrangler default ≈ enable workers.dev) | Unintended public storefront hostname on first deploy |
| `routes` | Not set (commented example only) | None active |
| `route` | Not set | None |
| `custom_domains` / `custom_domain` | Not set | None |
| Triggers (cron, queues consumers, email, etc.) | Not set | None |
| Environment overrides (`env.*`) | None | N/A |
| Workers Builds / `.github` deploy workflows | None found in repo | N/A |
| Accidental preview deploy script | `pnpm cf:deploy` → OpenNext deploy uses default **`wrangler.jsonc`** (preview), not production | Operational risk if used for “prod” |

---

## 2. Exact configuration changes (Stage B)

**File changed:** `wrangler.production.jsonc` only.

| Change | Detail | Status |
| --- | --- | --- |
| Set `"workers_dev": false` | Explicit; comment notes Vercel remains production | **PASS** |
| Routes / custom domains | Remain disabled (comments only) | **PASS** |
| Worker name `kashmiriloom` | Unchanged | **PASS** |
| KV `5b589316e16948a5bf799c569671a6c5` | Unchanged | **PASS** |
| D1 `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` | Unchanged | **PASS** |
| `ARGON2_HASHER` → `kashmiriloom-argon2` | Unchanged | **PASS** |
| DO migration `v1` / `DOQueueHandler` | Unchanged | **PASS** |
| OpenNext `main` / `assets` | Unchanged | **PASS** |
| Service bindings retained | Self + Argon2 | **PASS** |
| `wrangler.jsonc` (preview) | Untouched | **PASS** |

Parsed production config after change:

```json
{
  "name": "kashmiriloom",
  "workers_dev": false,
  "routes": null,
  "route": null,
  "custom_domains": null,
  "kv": "5b589316e16948a5bf799c569671a6c5",
  "d1": "0b8ca84c-1d1e-4ed6-954e-fe49bac0da29",
  "argon2": "kashmiriloom-argon2",
  "migration": { "tag": "v1", "new_sqlite_classes": ["DOQueueHandler"] }
}
```

---

## 3. Public endpoint exposure assessment (Stage C)

| Entry point | Present in prod config? | Assessment | Status |
| --- | --- | --- | --- |
| `*.workers.dev` | Disabled via `workers_dev: false` | No workers.dev publish intended | **PASS** (config) |
| Custom domain | No | No zone attach in config | **PASS** |
| `routes` / `route` | No (active) | No pattern attach | **PASS** |
| Cron / queue consumer / email inbound | No | No other HTTP/event public triggers in file | **PASS** |
| `ASSETS` binding | Yes | Serves only through Worker fetch — not an independent public URL without a trigger | **PASS** |
| Service bindings (`WORKER_SELF_REFERENCE`, `ARGON2_HASHER`) | Yes | Same-account Worker→Worker only; not public Internet entry | **PASS** |
| Durable Object | Yes | Invoked via binding; not a public hostname | **PASS** |
| Dashboard / API manual route attach after deploy | Outside config | Could still expose later if someone attaches routes in dashboard | **NOT VERIFIED** (human/process risk) |
| Live post-deploy “No targets” confirmation | Not deployed | Same pattern as Argon2 deploy with `workers_dev: false` | **NOT VERIFIED** until authorized deploy |

**Conclusion:** With current `wrangler.production.jsonc`, a future deploy can create Worker `kashmiriloom` **without** configured public HTTP triggers. Private use remains via service bindings (and internal DO/self-fetch once live). No other public entry point was found in-repo to remove; none were silently deleted.

---

## 4. Future deployment command effects (Stage D) — not executed

```bash
pnpm exec wrangler deploy -c wrangler.production.jsonc
```

| Expectation | Status |
| --- | --- |
| Targets Worker `kashmiriloom` | **PASS** (config `name`) |
| Uses production configuration file | **PASS** (`-c wrangler.production.jsonc`) |
| Deploys OpenNext bundle (`.open-next/worker.js` + assets) | **PASS** (config + dry-run upload of assets) |
| Applies DO migration `v1` | **PASS** (declared; apply only on real deploy — **NOT VERIFIED** live) |
| Binds prod KV / D1 IDs | **PASS** (dry-run binding table) |
| References `kashmiriloom-argon2` | **PASS** (dry-run + remote Worker exists @ `f47eb319-…`) |
| Avoids workers.dev endpoint | **PASS** (config `workers_dev: false`); live confirm **NOT VERIFIED** |
| Avoids custom domains / routes | **PASS** (none in config) |

**Do not use:** `pnpm cf:deploy` (preview path).

---

## 5. Local validation (Stage E)

| Check | Result | Status |
| --- | --- | --- |
| Config parse (`workers_dev: false`, IDs intact) | OK | **PASS** |
| `wrangler deploy --dry-run -c wrangler.production.jsonc` | Exit 0; `--dry-run: exiting now`; correct bindings | **PASS** |
| `tsc --noEmit` | Pass | **PASS** |
| Scoped ESLint | Pass | **PASS** |
| `test:preview-isolation` | 2/2 pass | **PASS** |
| Real deploy / DO migration | Not run | **NOT APPLICABLE** |

---

## 6. Regression checks (Stage F)

| Check | Status |
| --- | --- |
| Preview `wrangler.jsonc` unchanged this phase | **PASS** |
| `kashmiriloom` still absent (API 10007) | **PASS** |
| Argon2 still `f47eb319-47c8-4059-830e-15c8fc1d8b8b` | **PASS** |
| Prod KV / D1 IDs unchanged in config | **PASS** |
| Vercel remains active production (no Vercel changes) | **PASS** |
| No DO migration applied | **PASS** |

---

## 7. Remaining risks

1. Dashboard or CLI could attach routes/domains later outside this file.  
2. `pnpm cf:deploy` still deploys **preview**, not this hardened prod config.  
3. First authorized prod deploy still publishes full app code + applies irreversible DO `v1`, even with no public hostname.  
4. Without secrets, a private Worker is still incomplete for auth/DB.  
5. Live absence of workers.dev after deploy remains **NOT VERIFIED** until deploy authorization.

---

## 8. Explicit confirmation

**No Worker was deployed.**  
**No Durable Object migration was applied.**  
**No secrets, DNS, routes, domains, payments, emails, Mongo, Vercel, or Argon2 changes.**

---

## Phase verdict

**PASS** — production candidate config hardened with `workers_dev: false` and no enabled public routes/domains; local dry-run and isolation checks succeeded. Await separate authorization before any deploy.
