# Phase 3.7A — Production Argon2 Worker Deployment Report

**Phase outcome:** `kashmiriloom-argon2` deployed and verified.  
**Stopped:** No main app Worker deploy, no Durable Object migration, no DNS/routes, no payments, no Mongo mutations, no emails, no Vercel or preview changes.

---

## Deployment

| Field | Value |
| --- | --- |
| Worker name | `kashmiriloom-argon2` |
| Config | `scripts/argon2-production-worker/wrangler.jsonc` |
| Entry | `scripts/argon2-production-worker/worker.mjs` |
| Account | `1932ff1e31ef461c9381447e8afc936a` |
| Initial upload version | `aebb8c8c-5ed8-45ae-b27f-394123e313c4` |
| Initial upload time (UTC) | `2026-11-12T14:05:57.459Z` |
| Current version (after secret) | `f47eb319-47c8-4059-830e-15c8fc1d8b8b` |
| Secret change time (UTC) | `2026-11-12T14:06:14.411Z` |
| `workers_dev` | `false` |
| Routes / custom domains | None (“No targets deployed”) |
| Compatibility | `2025-10-08` + `nodejs_compat` |
| Wasm | `CompiledWasm` rules; `argon2-wasm-edge` |

**Command used (only):**  
`pnpm exec wrangler deploy -c ./scripts/argon2-production-worker/wrangler.jsonc`

**Not run:** `pnpm cf:deploy`, `wrangler deploy -c wrangler.production.jsonc`, any DO migration.

---

## Pre-deployment security checks

| Check | Result |
| --- | --- |
| Params m=19456, t=2, p=1, hashLength=32 | **PASS** (aligned with `password-params.ts`) |
| Timing-safe auth compare | **PASS** (`crypto.subtle.timingSafeEqual`) |
| No timing metrics / password logging in hasher | **PASS** |
| Body limit 4096; password 10–200 | **PASS** |
| Unauthorized → 404 | **PASS** |
| Verify fail-closed | **PASS** |
| Node/Vercel `hash-wasm` path unchanged | **PASS** |

No security STOP conditions hit.

---

## Secret configuration

| Item | Status |
| --- | --- |
| Secret name | `ARGON2_SERVICE_SECRET` |
| Mechanism | `wrangler secret put` (secret_text) — not vars, not committed |
| New production value (not preview) | **Configured** (value never printed / not in git) |
| Listed on Worker | Yes (`type: secret_text`) |
| Present on `kashmiriloom` app Worker | **N/A** — app Worker not deployed this phase |
| Local `.dev.vars` used only for ephemeral verify | Created temporarily, **removed after verify** |

---

## Verification results

Ephemeral remote caller (`wrangler dev --remote` + service binding to `kashmiriloom-argon2`) — **not** permanently deployed (`kashmiriloom-argon2-verify-ephemeral` does not exist on the account).

| # | Check | Result |
| --- | --- | --- |
| 1 | Deployment completed | **PASS** |
| 2 | Correct name + version | **PASS** — `kashmiriloom-argon2` @ `f47eb319-47c8-4059-830e-15c8fc1d8b8b` |
| 3 | Public unauthenticated access denied | **PASS** — `https://kashmiriloom-argon2.kashmiriloom.workers.dev/hash` → **404** (no PHC body) |
| 4 | Private service invocation | **PASS** — binding `ARGON2_HASHER` → live hasher returned 200 hash |
| 5 | Invalid auth rejected | **PASS** — missing key → 404; wrong key → 404 |
| 6 | Hash generation | **PASS** — prefix `$argon2id$v=19$m=19456,t=2,p=1$…` |
| 7 | Node PHC verifies on Worker | **PASS** |
| 8 | Worker PHC verifies on Node | **PASS** |
| 9 | Invalid / oversized rejected | **PASS** — `payload-too-large`, `invalid-password` |
| 10 | Secrets/passwords not in logs | **PASS** — wrangler showed `ARGON2_SERVICE_SECRET ("(hidden)")`; responses/codes only |

Synthetic password only: `Phase37A-Synthetic-Password-9!`  
Local library interop (`scripts/argon2-node-worker-interop.mjs`): **PASS** (identical PHC prefixes for shared salt).

---

## Service binding readiness

| Item | Status |
| --- | --- |
| Hasher ready to receive service bindings | **VERIFIED** (live remote binding call succeeded) |
| `wrangler.production.jsonc` already targets `kashmiriloom-argon2` | **PREPARED** (config only; app not deployed) |
| App Worker `kashmiriloom` exists | **No** — correctly unchanged |
| App holds matching `ARGON2_SERVICE_SECRET` | **NOT VERIFIED** — requires future app deploy + secret put |

---

## Explicit non-changes

| Resource | Status |
| --- | --- |
| `kashmiriloom` (main app Worker) | Not created / not deployed |
| Durable Object migrations | Not applied |
| DNS / domains / routes | Unchanged |
| `kashmiriloom-preview` | Not modified this phase (latest observed secret-change version pre-existed) |
| `kashmiriloom-argon2-probe` | Unchanged |
| Vercel production | Unchanged |
| Production MongoDB | Unchanged |
| Razorpay / emails | Not initiated |

---

## Warnings / unresolved

1. Production app Worker must receive the **same** `ARGON2_SERVICE_SECRET` before CF customer auth works end-to-end.  
2. Public workers.dev hostname returns Cloudflare HTML 404 (expected with `workers_dev: false`); keep routes unset.  
3. Wrangler noted live service binding during ephemeral verify — expected; ephemeral Worker was not left deployed.  
4. Main production cutover, DO migration, and DNS remain separately authorized.

---

## Stop condition

Phase 3.7A complete. Await separate authorization for any further production steps.
