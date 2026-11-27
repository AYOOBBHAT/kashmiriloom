# Phase 3.7B.4 — Production Argon2 Integration Verification

**Checked:** 2026-11-16. Wrangler **4.159.0**.  
**No secret was printed, retrieved, or rotated. No Worker was deployed by this report. No DNS, route, `workers_dev`, Vercel, MongoDB, Razorpay, or customer data change.**

The first pass of this phase could not call the live hasher. A later run of `node ./scripts/argon2-production-worker/run-phase37a-verify.mjs` did. Both are recorded below. Hash strings, passwords, secrets, and authorization headers are omitted.

---

## What is deployed

Recorded before the private harness run:

| Worker | History | Current version at that time |
| --- | --- | --- |
| `kashmiriloom` | Upload `b88e1d75-c43b-4b09-9382-a01fd266d08e` at `2026-11-16T16:19:48.706Z` | **`42783eb4-5b99-4560-8392-cff24d6bedb0`** (Secret Change `2026-11-16T16:24:54.690Z`) |
| `kashmiriloom-argon2` | Earlier upload `aebb8c8c-…`, then secret changes | **`f3c6cec6-76ab-441a-9577-9eb9c2d124c1`** (Secret Change `2026-11-16T16:15:06.242Z`) |

`b88e1d75-…` is the script upload. Each `secret put` creates a newer version. The active main Worker at that listing was `42783eb4-…`, not the upload id.

`wrangler secret list` showed the name `ARGON2_SERVICE_SECRET` (`secret_text`) on **both** Workers. Values were not requested and were not shown.

Public `GET` without credentials, from the first pass:

| URL | Status |
| --- | --- |
| `https://kashmiriloom.kashmiriloom.workers.dev/` | **404** |
| `https://kashmiriloom-argon2.kashmiriloom.workers.dev/hash` | **404** |

The production route `/api/preview/argon2-probe` stays unusable for this proof: it returns 404 unless `PREVIEW_STAGING_GUARD=1`, which production must not set.

---

## Local tests vs deployed Workers

| Command | What it runs | Hits deployed Workers? |
| --- | --- | --- |
| `pnpm test:customer-argon2` | `hash-wasm` in Node. `OPEN_NEXT_ORIGIN` is unset, so `hashCustomerPassword` never imports the service-binding caller | **No** |
| `node ./scripts/argon2-node-worker-interop.mjs` | Node `hash-wasm` and local `argon2-wasm-edge` bytes compiled in this process | **No** |
| `run-phase37a-verify.mjs` | `wrangler dev --remote` plus service binding to `kashmiriloom-argon2` | **Yes, hasher only** — see the later run |

Local library commands from the first pass exited 0. Parameters stayed `m=19456,t=2,p=1`. Those results do not by themselves prove the deployed Worker.

Code path: `lib/customers/password-argon2-workers.ts` posts to `https://argon2-hasher.internal` through `env.ARGON2_HASHER` with an authentication header taken from `ARGON2_SERVICE_SECRET`, an 8s timeout, and a refusal of hashes that are not `$argon2id$` with `m=19456,t=2,p=1`.

---

## Later private hasher verification

**Overall:** 8 passed, 0 failed.  
**Method:** temporary remote caller using `wrangler dev --remote`.  
**Binding:** the caller's `ARGON2_HASHER` targeted the deployed `kashmiriloom-argon2` Worker. Wrangler logged that binding and `bound to live services: ARGON2_HASHER (kashmiriloom-argon2)`.  
**Scope:** this verified the deployed Argon2 Worker, not the deployed main application Worker.

| Check | Result | HTTP status |
| --- | --- | --- |
| Missing authentication key | **PASS** | 404 |
| Wrong authentication key | **PASS** | 404 |
| Private service hash | **PASS** | 200 |
| Node-generated hash verified on Worker | **PASS** | 200 |
| Worker-generated hash verified on Node | **PASS** | 200 |
| Oversized body rejected | **PASS** | 400 |
| Invalid password rejected | **PASS** | 400 |
| Public unauthenticated access denied | **PASS** | 404 |

The Node verification of the Worker-generated hash is a local `hash-wasm` check of the hash returned by the HTTP 200 private hash call. It is not a second request to the Worker. The table status 200 refers to that hash response.

### Argon2 parameters verified

Returned by the deployed hasher on the private hash call:

| Parameter | Value |
| --- | --- |
| Algorithm | Argon2id |
| Version | 19 |
| Memory | 19456 KiB |
| Iterations | 2 |
| Parallelism | 1 |
| Hash length | 32 bytes |

### Security observations

- Missing and incorrect authentication credentials were rejected with 404.
- The deployed hasher was reached through its private service binding.
- Public unauthenticated access returned 404.
- No secret values were printed.
- Wrangler showed the secret as `(hidden)`.

### Warning

Node.js emitted `DEP0190` because the harness starts Wrangler with `shell: true`. The warning did not stop the eight checks. The harness was not changed for this report.

---

## Updated check list

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Argon2 Worker authentication | **PASS** | Missing key and wrong key returned 404 from the deployed hasher |
| 2 | Main Worker → `ARGON2_HASHER` | **NOT TESTED** | The temporary caller used the same binding name and service. The deployed `kashmiriloom` isolate was not invoked |
| 3 | Password hash generation on the deployed hasher | **PASS** | Private `/hash` HTTP 200 with the parameters above |
| 4 | Password verification on the deployed hasher | **PASS** | Node-generated PHC verified on the Worker, HTTP 200 |
| 5 | Node-to-Worker PHC compatibility | **PASS** | Both directions passed against the deployed hasher. The earlier local-only interop test remains a separate, non-deployed check |
| 6 | Rejection of invalid service credentials | **PASS** | Live 404s for a missing key and a wrong key |
| 7 | Secrets never printed or logged | **PASS** | Secret list and Wrangler showed the name or `(hidden)` only |

---

## Remaining limitations

- The deployed main `kashmiriloom` Worker was not invoked by this test.
- Its own `ARGON2_HASHER` binding remains unverified from the main Worker's isolate.
- Customer login and password verification through the deployed application remain untested.
- The test does not establish that the entire Cloudflare application is production-ready.

Proving the main isolate still needs a private path that does not accept a caller-supplied password and does not echo the secret. `/api/preview/argon2-probe` is that shape, but it stays off while `PREVIEW_STAGING_GUARD` is unset. Turning that guard on, or deploying another version to expose it, was not done.

---

## Stop

The deployed hasher passed the eight private checks. The deployed main Worker binding and application login remain **NOT TESTED**.
