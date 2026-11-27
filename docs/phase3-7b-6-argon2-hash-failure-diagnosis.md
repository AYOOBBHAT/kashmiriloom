# Phase 3.7B.6 — Private Argon2 Hash Failure Diagnosis

**Result:** The hash step threw in the test harness. It did not show a hasher JSON error. Password verification and PHC checks never ran.

No secret was read or printed. `.dev.vars` was not opened. No Worker was deployed or changed.

---

## What the hash request was

`run-phase37a-verify.mjs` sends:

`POST http://127.0.0.1:<random>/?mode=valid&path=/hash`

Body: `{"password":"Phase37A-Synthetic-Password-9!"}`  
Header: `content-type: application/json` only. The service key is added by the temporary caller, not by this request.

`verify-caller.mjs` reads `ARGON2_SERVICE_SECRET` from its environment, sets `x-argon2-service-key`, and forwards:

`POST https://argon2-hasher.internal/hash`

through binding `ARGON2_HASHER`.

A successful hasher response is JSON: `{ "ok": true, "hash": "$argon2id$...", "params": { ... } }`.  
Every handled hasher failure (`payload-too-large`, `invalid-password`, `hash-failed`, verify mismatch) is also JSON.

The only empty body in `scripts/argon2-production-worker/worker.mjs` is:

```javascript
return new Response(null, { status: 404 });
```

That is returned when `authorized()` is false (missing key, length under 32, or value mismatch) and when the path is not `/hash` or `/verify`.

---

## Root cause

**Established:** `res.json()` in `run-phase37a-verify.mjs` (the valid `/hash` call) ran on an empty body. Node reports that as `SyntaxError: Unexpected end of JSON input` at `JSON.parse`. The stack is in the test process, not inside the hasher.

**Established:** The deployed hasher returns an empty body for that request only as HTTP 404. After a key is accepted, `/hash` always returns JSON, including `hash-failed`.

**Conclusion:** The temporary caller reached `kashmiriloom-argon2`, and the hasher rejected the key used for `mode=valid`. The harness then crashed on the empty 404 instead of recording the status. That is why later checks did not run.

The missing-key and wrong-key checks passed with `upstream: 404` for the same reason: those requests are supposed to be rejected, and those checks do not parse JSON.

---

## Evidence

| Evidence | What it shows |
| --- | --- |
| Terminal lines for the two auth checks | Status 404 and `x-verify-upstream-status: 404` before the crash |
| `wrangler-2026-11-16_16-45-34_968.log` | `Using secrets defined in scripts\argon2-production-worker\.dev.vars` |
| Same log | `env.ARGON2_HASHER (kashmiriloom-argon2)` and `bound to live services: ARGON2_HASHER (kashmiriloom-argon2)` |
| Same log | Remote preview upload of the caller succeeded (`edge-preview` HTTP 200). This is not a production deploy |
| Hasher source | Empty body is only the 404 path. Accepted `/hash` is `Response.json` |
| Harness source | The valid hash and verify calls use `res.json()` with no empty-body guard. The later 400 checks use `.catch` |

Wrangler did not write the third request’s status. The harness throws before it logs that response, and it kills the dev process in `finally`, so the request line never reached the summary. The status code of the failed hash call was not captured. The empty-body behavior of this hasher makes 404 the matching explanation.

Not established, because `.dev.vars` was not read: whether the local value is the wrong secret, has surrounding whitespace that trim does not fully fix, or is shorter than 32 characters. Any of those makes `authorized()` return false.

Not the cause: a local mock hasher. The log shows the live service binding. A hash exception inside the deployed Worker would have returned JSON `hash-failed`, which `res.json()` can parse.

---

## Safe corrective action

Do not rotate the secret and do not deploy.

1. Change the harness so an empty body records `status` and `x-verify-upstream-status` and is a failed check, not an exception. Do that before another run, or the same 404 will crash again.
2. On the next run, if valid `/hash` is still 404, the local `.dev.vars` value does not match the secret already stored on `kashmiriloom-argon2`. Replace that local line from the password-manager entry used for both Workers. Do not generate a new value unless both Workers are updated together under a separate authorization.
3. Delete `.dev.vars` after the run. Do not print it.

The binding target is already the deployed hasher. No route or `workers_dev` change is required for this test.
