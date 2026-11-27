# Phase 3.7B.3A — Argon2 Service Secret Recovery Assessment

**Classification:** `ORIGINAL_SECRET_NOT_FOUND`

**Worker:** `kashmiriloom-argon2` @ `f47eb319-47c8-4059-830e-15c8fc1d8b8b`  
**Secret name:** `ARGON2_SERVICE_SECRET`  
**This assessment did not print, retrieve, rotate, or rewrite the secret.**

Cloudflare reporting the name as configured is **not** evidence that a copy is available to the operator.

---

## Evidence

| Source | What it records | Value retained? |
| --- | --- | --- |
| `docs/phase3-7a-argon2-deployment-report.md` | Secret put succeeded; value never printed / not in git; local `.dev.vars` created only for verify and **removed after verify** | No |
| `docs/phase3-6-argon2-production-worker.md` | Future `secret put` instructions and the ≥32 character rule | No |
| `docs/phase3-7b-2-production-secrets-status.md` | Hasher secret **CONFIGURED** by name; caller still pending the same value | No |
| `docs/phase3-7b-3-final-deployment-preflight-report.md` | Retention outside Cloudflare marked **NOT VERIFIED**; API cannot return the value | No |
| `.dev.vars.example` | Placeholder text for the **preview** probe, not the production value | No |
| `scripts/argon2-production-worker/` | Worker and verify scripts read `env.ARGON2_SERVICE_SECRET`. No `.dev.vars` file remains in that directory | No |
| `.gitignore` | `.dev.vars`, `.dev.vars.*`, and `.env*` are ignored (example files excepted) | Prevents commit; does not store the value |
| Tracked docs and scripts | The variable **name** appears. No production secret body is stored in those files | No |

Phase 3.7A generated the secret in memory, sent it to `wrangler secret put` on stdin, wrote a temporary local file for the ephemeral verify caller, then deleted that file. Only successful configuration was kept in the report.

No password-manager path, sealed file, or other secure local source is documented in the repository.

---

## Recommended next action

Do **not** invent a second secret for `kashmiriloom` alone. It would not match the hasher.

Before the main Worker is given this secret, run a **coordinated rotation** (separate authorization). Leave `kashmiriloom-argon2` on `f47eb319-…` until that rotation is proven.

### Rotation procedure (not executed)

1. Generate a new high-entropy value locally (at least 32 characters). Keep it only in the operator’s secret store and in the stdin pipe. Do not write it into git, chat, or reports.
2. Update the hasher first, stdin only:

```bash
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c ./scripts/argon2-production-worker/wrangler.jsonc
```

3. After `kashmiriloom` exists, put the **same** value:

```bash
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c wrangler.production.jsonc
```

4. Prove private interoperability with a synthetic password only: service-binding `/hash` and `/verify`, Node `hash-wasm` verifies the Worker PHC string, and the Worker verifies a Node PHC string. Parameters stay m=19456, t=2, p=1, hashLength=32. Wrong or missing key must stay 404.
5. Until step 4 passes, do not attach a public route to `kashmiriloom`. If the new hasher secret fails verification, put the previous procedure on hold and do not deploy a second unrelated value. The current hasher keeps working for its own binding; the main Worker must not be pointed at it with a mismatched secret.

Preview `kashmiriloom-argon2-probe` keeps its own secret. Do not copy the preview value onto production.

---

## Stop confirmation

No deployment, secret change, DNS change, payment, email, or production data change was made.
