# Phase 3.7B.3B — Coordinated Argon2 Secret Rotation Plan

**Status:** Preparation only. Nothing in this plan was executed.  
**Classification carried forward:** `ORIGINAL_SECRET_NOT_FOUND` (`docs/phase3-7b-3a-argon2-secret-recovery-report.md`).  
**Wrangler checked:** `4.159.0` (`pnpm exec wrangler --version`). `secret put` accepts only `<key>` and optional `--name` / `-c`. It has **no** `--value` flag and **no** flag that refuses to create a missing Worker.

---

## Secret name and how it is sent

Both Workers use the same variable name: **`ARGON2_SERVICE_SECRET`**.

| Worker | How the name is read | Minimum |
| --- | --- | --- |
| `kashmiriloom-argon2` | `env.ARGON2_SERVICE_SECRET` in `scripts/argon2-production-worker/worker.mjs` | Trimmed length ≥ 32, or every caller gets **404** |
| Future `kashmiriloom` | `env.ARGON2_SERVICE_SECRET` in `lib/customers/password-argon2-workers.ts` | Trimmed length ≥ 32, or the caller throws before fetch |

The main Worker does not call a public URL. It uses the service binding `ARGON2_HASHER` → `kashmiriloom-argon2` (`wrangler.production.jsonc`) and sends the secret as the header **`x-argon2-service-key`**. The hasher compares that header to its own `ARGON2_SERVICE_SECRET` with `crypto.subtle.timingSafeEqual`. A mismatch returns **404**, not 401.

Preview `kashmiriloom-argon2-probe` has a different secret. Do not copy it.

Parameters stay **m=19456, t=2, p=1, hashLength=32**. Rotation does not change them.

---

## Must the main Worker exist first?

**Yes, before its own `secret put`.**

`kashmiriloom` does not exist. On Wrangler 4.159.0, `secret put` against a missing name prompts to create a Worker and, in a non-interactive session, answered **yes**. That created an empty stub (`docs/phase3-7b-2-secrets-audit-report.md`), not the OpenNext app, and did not apply `wrangler.production.jsonc`.

Do not run `secret put` for `kashmiriloom` until `wrangler deployments list -c wrangler.production.jsonc` shows the Worker already exists.

Creating that Worker is a **separate** authorization. The command that does it is:

```bash
pnpm exec wrangler deploy -c wrangler.production.jsonc
```

That is not a secret-only operation. It publishes the OpenNext bundle and applies Durable Object migration **`v1`** (`new_sqlite_classes: ["DOQueueHandler"]`). That migration is not reversible by a later code rollback. `workers_dev` is `false` and no routes are configured, so this still does not attach the storefront. Vercel remains production only if DNS is left unchanged.

`pnpm cf:deploy` targets preview `wrangler.jsonc`. Do not use it here.

The hasher rotation below does **not** require that deploy.

---

## Generate and retain one value

Do this in an operator terminal, not in chat, not as a command-line argument, and not in a tracked file.

1. Generate 48 random bytes with the OS CSPRNG and encode them (base64 is fine). On Windows, use `RandomNumberGenerator`, not `Get-Random`.
2. Store that single value in a password manager entry named for this rotation. That entry is what is typed into **both** prompts.
3. Do not write it into `.env`, source, docs, or shell history. If a gitignored temp file is unavoidable, delete it after both Workers accept it. `.gitignore` already ignores `.dev.vars` and `.env*`; ignore is not a substitute for deletion.
4. Confirm the decoded or raw length is at least 32 characters after trim. The hasher rejects a shorter value by returning 404 for every request.

Two separately generated values will not match. Generate once.

---

## Exact commands (do not run until authorized)

### 1. Hasher only — Worker already exists

Confirm the script is present, then put the secret. Wrangler prompts `Enter a secret value:` and does not echo a TTY. Paste from the password manager. Do not pipe the value through `echo` or `Write-Output` if that would print it.

```bash
pnpm exec wrangler deployments list -c ./scripts/argon2-production-worker/wrangler.jsonc
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c ./scripts/argon2-production-worker/wrangler.jsonc
pnpm exec wrangler secret list -c ./scripts/argon2-production-worker/wrangler.jsonc
```

`secret list` must show the **name** `ARGON2_SERVICE_SECRET` and type `secret_text`. It must not print the value. Expect a new deployment whose source is `Secret Change`. Routes stay absent because `workers_dev` is `false` in `scripts/argon2-production-worker/wrangler.jsonc`.

This does not deploy `kashmiriloom` and does not apply Durable Object migration `v1`.

Vercel customer passwords keep using in-process `hash-wasm`. Nothing in production calls `kashmiriloom-argon2` until the main Worker exists and holds the same secret. Rotating the hasher now does not log out Vercel customers.

### 2. Main Worker — only after an authorized deploy

```bash
pnpm exec wrangler deployments list -c wrangler.production.jsonc
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c wrangler.production.jsonc
pnpm exec wrangler secret list -c wrangler.production.jsonc
```

Stop if the deployments list returns “Worker does not exist” (API 10007). Do not answer “yes” to a create prompt.

Use the password-manager value from step 1, not a new generation.

Other production secrets (`MONGODB_URI`, and the rest of the Phase 3.7B.2 inventory) are still required before the private Worker can serve auth or data. They are outside this rotation. The isolate can boot without them and fails closed on use.

---

## Verification

Use a synthetic password only. Do not use a customer password.

After the hasher secret change, and again after the main Worker has the same secret:

| Check | Expected |
| --- | --- |
| Missing or wrong `x-argon2-service-key` | **404** |
| `POST /hash` with the matching key | `$argon2id$v=19$m=19456,t=2,p=1$` |
| Worker PHC verified by Node `hash-wasm` | match |
| Node PHC verified by Worker `POST /verify` | `{ ok: true, matches: true }` |
| Body over 4096 bytes or password shorter than 10 | **400** |
| Public `workers.dev` URL | **404**, no PHC body |

The existing ephemeral caller is `scripts/argon2-production-worker/run-phase37a-verify.mjs`. It needs the secret in gitignored `scripts/argon2-production-worker/.dev.vars` for `wrangler dev --remote`. Delete that file when the run finishes. Do not deploy `verify-caller.wrangler.jsonc`.

Until `kashmiriloom` is deployed, only the hasher-side checks can run. Main-Worker binding checks wait for that deploy plus `secret put`.

---

## Rollback

| Situation | Action |
| --- | --- |
| Original secret | **Cannot be restored.** It was not retained. |
| New value saved, hasher updated, main not deployed | No production caller is affected. Keep the password-manager entry. To put a different value, run `secret put` on the hasher again with the replacement, then use that same replacement later on `kashmiriloom`. |
| Hasher and main differ | Auth fails closed (404 / caller error). Put the password-manager value again on the Worker that drifted. Do not generate a third value unless both are updated together. |
| Main deploy applied migration `v1` | Code rollback cannot remove that migration. Secret rotation does not undo it. |
| `secret put` offers to create `kashmiriloom` | Answer **no**. If a stub appears anyway, stop and delete only that stub under a separate decision. Do not continue the rotation on a stub. |

There is no Wrangler command that reads the current secret back. The password-manager copy is the only rollback source after rotation.

---

## Risks

1. Non-interactive `secret put` on a missing `kashmiriloom` creates a stub Worker. Proven on Wrangler 4.159.0.
2. `wrangler deploy -c wrangler.production.jsonc` applies irreversible Durable Object migration `v1` and publishes the app, even with `workers_dev: false`.
3. Losing the new password-manager entry repeats this recovery failure.
4. A hasher-only rotation does not change Vercel. It does invalidate the lost previous key, which already cannot be used.

---

## Unresolved

1. Whether the operator will authorize the hasher `secret put` before the main Worker deploy. The hasher step does not need the main deploy.
2. Whether main-Worker creation will be authorized in the same window. If not, the new secret must remain in the password manager until that deploy.
3. `secret put -c wrangler.production.jsonc` on a **missing** Worker was not re-tested. Treat it as forbidden. Existence must be confirmed first.

---

## Stop confirmation

No secret was generated or displayed. `wrangler secret put` was not run. Neither Worker was deployed, deleted, or modified. DNS, routes, payments, MongoDB, Vercel, and preview config were not changed.
