# Phase 3.7B.5 — Private Deployed Argon2 Test Preparation

**Status:** Instructions only. `.dev.vars` was not created. No secret was read, printed, generated, or rotated. No Worker was deployed.

This does **not** call the deployed main Worker `kashmiriloom`. Nothing in the repo can do that while `workers_dev` is false and no route exists. The harness below calls the already-deployed hasher `kashmiriloom-argon2` through a temporary remote preview that has its own `ARGON2_HASHER` binding to that same service name.

---

## What the harness actually does

| Question | Answer |
| --- | --- |
| Caller | Local `scripts/argon2-production-worker/verify-caller.mjs`, started by `run-phase37a-verify.mjs` |
| Command | `wrangler dev -c ./scripts/argon2-production-worker/verify-caller.wrangler.jsonc --remote` on `127.0.0.1` only |
| Argon2 target | Binding `ARGON2_HASHER` → service `kashmiriloom-argon2` |
| Remote or local hasher? | **Remote deployed Worker.** Phase 3.7A logged `bound to live services: ARGON2_HASHER (kashmiriloom-argon2)` and `Starting remote preview...` |
| Local hasher? | No. `verify-caller.mjs` does not hash. It forwards to the binding |
| Main Worker `kashmiriloom`? | **Not invoked.** Its deployed script (`42783eb4-…`) is not the preview |
| Permanent publish? | `wrangler dev` is not `wrangler deploy`. Phase 3.7A left no script named `kashmiriloom-argon2-verify-ephemeral`. Do not deploy this config. `workers_dev: true` in the file applies only if someone deploys it |
| Routes / DNS | None. The test client talks to localhost |

`--remote` uploads a **temporary** preview of the tiny caller so the service binding can reach the live hasher. It does not attach a route to `kashmiriloom` or `kashmiriloom-argon2`, and it does not change `workers_dev` on those Workers.

---

## `.dev.vars`

**Path that Phase 3.7A used successfully:**

`scripts/argon2-production-worker/.dev.vars`

Wrangler loaded it because that directory holds `verify-caller.wrangler.jsonc`. A `.dev.vars` at the repo root is not the file this config reads.

**Format:** one line, dotenv style, no `export`, no quotes unless the value itself needs them:

```text
ARGON2_SERVICE_SECRET=<paste from the password manager>
```

The caller trims the value and sends it as `x-argon2-service-key`. The deployed hasher accepts the request only when that header matches its own `ARGON2_SERVICE_SECRET` and the trimmed length is at least 32.

The value must be the **current** production secret, the one put on both Workers during the rotation. A newly generated value will not match.

---

## What the run checks

`run-phase37a-verify.mjs` uses the synthetic password `Phase37A-Synthetic-Password-9!` only.

| Check | How |
| --- | --- |
| Missing key | `mode=missing-key` → hasher **404** |
| Wrong key | `mode=wrong-key` sends `x` repeated, not the real secret → **404** |
| Hash | `POST /hash` through the live binding |
| Verify | Node `hash-wasm` PHC checked by the deployed hasher; deployed PHC checked by Node |
| Parameter guard | Prefix `$argon2id$v=19$m=19456,t=2,p=1$` |
| Oversized body / short password | **400** |
| Public hostname | Unauthenticated `GET` of the hasher `workers.dev` URL expects **404** |

`scripts/argon2-node-worker-interop.mjs` is separate. It never contacts Cloudflare.

---

## Protect the local copy

`.gitignore` lists `.dev.vars` and `.dev.vars.*` in any directory. That prevents a normal commit. It does not stop a terminal from printing the file.

- Create the file in an editor or by a redirect that does not echo the value. Do not `Get-Content`, `type`, or `cat` it.
- Do not pass the value as a Wrangler argument. Wrangler 4.159.0 has no `--value` flag.
- Wrangler prints the binding as `ARGON2_SERVICE_SECRET ("(hidden)")`.
- The harness redacts `ARGON2_SERVICE_SECRET=` in the log snippet it prints. Hash prefixes are not the service secret. Still do not copy a full PHC into chat if you would rather not.
- Delete `scripts/argon2-production-worker/.dev.vars` when the run finishes, including after a failure.
- Do not commit the file. `git status` should show it only as ignored, or not at all.

---

## Manual steps

Run from the repo root, in your own terminal, after you have created the `.dev.vars` file yourself.

```bash
node ./scripts/argon2-production-worker/run-phase37a-verify.mjs
```

Then delete the file:

```bash
Remove-Item -Force .\scripts\argon2-production-worker\.dev.vars
```

Confirm the ephemeral name was not published:

```bash
pnpm exec wrangler deployments list --name kashmiriloom-argon2-verify-ephemeral
```

Expect “does not exist”. Also confirm `kashmiriloom` and `kashmiriloom-argon2` versions did not change.

Stop `wrangler dev` if it is still running after the script exits. The script sends a terminate signal; if a process remains, stop that process only.

---

## What this still will not prove

A pass proves the **deployed hasher** accepts this secret, rejects a bad key, and returns a PHC string that Node can verify.

It does not prove the deployed `kashmiriloom` isolate reads its own `ARGON2_SERVICE_SECRET` and calls `ARGON2_HASHER`. That isolate has no public hostname. Reaching it would mean a route, `workers_dev: true`, or another deployed caller. Those are out of scope.

`wrangler dev -c wrangler.production.jsonc --remote` would run the local OpenNext bundle in a remote preview with the production binding. That is still not the deployed version `42783eb4-…`, and it is a much larger preview. Do not use it for this test.
