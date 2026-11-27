# Phase 3.6 Report — Supporting Worker Runtime Preparation

**Phase outcome:** Preparation and local validation complete.  
**Deploy / DO migration / secrets / DNS:** **not performed**.

---

## Proposed production architecture

```
[Browser] → (future) Worker kashmiriloom
              ├─ KV NEXT_INC_CACHE_KV  → kashmiriloom-inc-cache (5b589316…)
              ├─ D1 NEXT_TAG_CACHE_D1  → kashmiriloom-tag-cache (0b8ca84c…)
              ├─ DO NEXT_CACHE_DO_QUEUE → DOQueueHandler (namespace created on first deploy)
              ├─ service WORKER_SELF_REFERENCE → kashmiriloom
              └─ service ARGON2_HASHER → Worker kashmiriloom-argon2
                    └─ secret ARGON2_SERVICE_SECRET (shared; not set this phase)

Vercel remains active production today.
Preview (kashmiriloom-preview @ 2ca585b1-20e9-414e-9c5c-bd5554338a25) untouched.
```

---

## Deliverables

| Document | Status |
| --- | --- |
| `docs/phase3-6-argon2-production-worker.md` | Written |
| `docs/phase3-6-durable-object-migration-plan.md` | Written |
| `docs/phase3-6-production-runtime-config.md` | Written |
| `docs/phase3-6-report.md` | This file |
| `scripts/argon2-production-worker/*` | Local PREPARED entry (not deployed) |

---

## A. Argon2 — findings

| Item | Classification |
| --- | --- |
| Prod name `kashmiriloom-argon2` | **PREPARED** |
| Hardened entry (timing-safe auth, no timing metrics, 404 unauth, 4KB limit, fail-closed verify) | **PREPARED** |
| Service binding from `wrangler.production.jsonc` | **PREPARED** |
| PHC params m=19456,t=2,p=1,hashLength=32 | Unchanged; unit tests below |
| Deployed production hasher | **NOT VERIFIED** |
| Preview probe modified | No |

Probe is fine for preview; production should use the hardened entry, not the probe Worker name.

---

## B. Durable Object — findings

| Item | Classification |
| --- | --- |
| Separate prod namespace via Worker `kashmiriloom` | **PREPARED** design |
| Migration `v1` / `new_sqlite_classes: ["DOQueueHandler"]` | Declared; **not applied** |
| Required for OpenNext queue path | Yes (integration) |
| Required for payment/Mongo correctness | No |
| Mandatory apply point | First `wrangler deploy -c wrangler.production.jsonc` |
| Namespace ID | Not invented; **NOT VERIFIED** until deploy |

---

## C. Runtime config — findings

| Item | Classification |
| --- | --- |
| KV / D1 production IDs in config | **VERIFIED** (match Phase 3.5 provisioned resources) |
| Preview IDs excluded | **VERIFIED** by inspection |
| Argon2 service name | **PREPARED** → `kashmiriloom-argon2` |
| Observability / compat flags | **PREPARED** (aligned with preview where intentional) |
| Secrets / routes / DNS | Unchanged / **NOT VERIFIED** (intentionally unset) |

---

## D. Runtime compatibility review

| Stack | Finding |
| --- | --- |
| Next.js 16.4.2 | Cache Components/PPR preserved; no upgrade |
| OpenNext 1.20.15 | DOQueueHandler + KV/D1 tag/inc cache path matches current preview |
| Wrangler 4.159.0 | Config schema / dry-run used for validation |
| Argon2 | Node `hash-wasm` + Workers `argon2-wasm-edge` PHC compatible at fixed params |
| Mongo | Connection handling unchanged; CF path still subject to Worker CPU/log limits known from preview |
| Cache invalidation | Tag-only catalogue expire (Phase 3.3); DO supports OpenNext async queue |
| Payments / webhooks | No Worker topology change required for settlement; CF cutover still **NOT VERIFIED** |

**Version-specific notes:** Local `DOQueueHandler` “not exported” warnings during `next build` / wrangler local remain known noise. DO SQLite billing / storage rules follow Cloudflare’s current Durable Objects SQLite product (monitor at cutover). Do not upgrade OpenNext/Next/Wrangler without authorization.

---

## E. Tests and results

| Check | Result |
| --- | --- |
| TypeScript (`tsc --noEmit`) | **VERIFIED** — pass |
| Scoped ESLint (caller + params + prod hasher) | **VERIFIED** — pass |
| Argon2 unit / interoperability (`test:customer-argon2`) | **VERIFIED** — 2/2 pass |
| Preview isolation tests | **VERIFIED** — 2/2 pass |
| Wrangler dry-run `-c wrangler.production.jsonc` | **VERIFIED** — bindings show prod KV/D1, `ARGON2_HASHER`→`kashmiriloom-argon2`, DO class; `--dry-run` exited |
| Wrangler dry-run Argon2 prod config | **VERIFIED** — bundle builds; no public bindings; `--dry-run` exited |
| `next build` | **VERIFIED** — pass (Cache Components + PPR on; known local DO warning) |
| `cf:build` | **VERIFIED** — OpenNext 1.20.15 / Next 16.4.2 complete |
| Production Argon2 live hash/verify | **NOT VERIFIED** (not deployed) |
| Production DO migration | **NOT VERIFIED** (not applied) |
| End-to-end CF production auth | **NOT VERIFIED** |

---

## Future deployment commands (authorization required)

```bash
pnpm exec wrangler deploy -c ./scripts/argon2-production-worker/wrangler.jsonc
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c ./scripts/argon2-production-worker/wrangler.jsonc
pnpm cf:build
pnpm exec wrangler deploy -c wrangler.production.jsonc
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c wrangler.production.jsonc
# plus remaining app secrets; DNS/routes only under separate auth
```

---

## Unresolved risks

1. First prod app deploy applies irreversible DO migration `v1`.  
2. Argon2 service binding fails closed until `kashmiriloom-argon2` exists and secrets match.  
3. R2 incremental cache still optional / unverified.  
4. Mongo + Worker CPU/log ceilings observed on preview may recur on production Worker.  
5. Vercel remains production; dual-path drift if CF secrets diverge.  
6. Hardened hasher not yet smoke-tested against live service binding.

---

## Stop condition

Phase 3.6 stops at preparation + local validation.  
**Await separate authorization** before deploying supporting Workers or applying Durable Object migrations.
