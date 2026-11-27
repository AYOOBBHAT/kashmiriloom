# Phase 3.6 — Production Argon2 Worker

**Status:** **PREPARED** (local entry + design). **NOT VERIFIED** on Cloudflare (not deployed).  
**Preview probe:** `kashmiriloom-argon2-probe` — leave unchanged.

---

## Proposed architecture

| Item | Value |
| --- | --- |
| Production Worker name | `kashmiriloom-argon2` |
| Preview Worker name | `kashmiriloom-argon2-probe` (existing) |
| Local entry (prepared) | `scripts/argon2-production-worker/worker.mjs` |
| Local wrangler (prepared) | `scripts/argon2-production-worker/wrangler.jsonc` |
| App binding | `ARGON2_HASHER` → service `kashmiriloom-argon2` (`wrangler.production.jsonc`) |
| Auth header | `x-argon2-service-key` = shared `ARGON2_SERVICE_SECRET` (≥32 chars) on both Workers |
| Caller | `lib/customers/password-argon2-workers.ts` (8s AbortSignal; PHC param guard) |
| Node/Vercel path | Unchanged `hash-wasm` when `OPEN_NEXT_ORIGIN` unset |

Parameters (must not change): **m=19456, t=2, p=1, hashLength=32** (`lib/customers/password-params.ts`).

---

## Preview probe assessment

| Requirement | Probe status | Production entry |
| --- | --- | --- |
| Separate name | Preview-only name | **PREPARED** `kashmiriloom-argon2` |
| No unauthenticated public API | `workers_dev: false`; unauthorized → **404** | Same |
| Private service binding | Used by preview app | Same design |
| Auth validated | Header equality | **Hardened** timing-safe compare |
| Body limits | 4096 bytes | Same |
| PHC / Node compatibility | Same PARAMS + encoded `$argon2id$` | Same; caller checks `m=,t=,p=` |
| Timeout | Caller 8s abort | Same caller |
| Fail closed | Verify catch → `matches: false`; missing secret → no auth | Same |
| No password logging | Errors are codes only | Same; timing fields removed from JSON |

**Verdict:** Probe is operationally suitable for preview but not ideal as the production artifact (timing metrics in responses; non-constant-time key compare). Production uses the **hardened entry** under `scripts/argon2-production-worker/` without modifying the probe.

---

## Security requirements (deploy checklist)

1. Set `ARGON2_SERVICE_SECRET` on **both** `kashmiriloom` and `kashmiriloom-argon2` (same value).  
2. Confirm `workers_dev: false` after deploy.  
3. Do not expose HTTP routes on a custom domain for the hasher.  
4. Never log request bodies or hashes in app or hasher observability.  
5. Keep Argon2id parameters identical to Node.

---

## Future deploy commands (NOT RUN)

```bash
# FUTURE AUTH
pnpm exec wrangler deploy -c ./scripts/argon2-production-worker/wrangler.jsonc
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c ./scripts/argon2-production-worker/wrangler.jsonc
# Also put the same secret on the app Worker when it is deployed.
```

Smoke (after app+hasher deploy, still not this phase): customer register/login on dark CF host; confirm PHC prefix `$argon2id$v=19$m=19456,t=2,p=1$`.
