# Phase 3.4 — Production deployment and rollback (commands only)

**Status:** Documented for a **future authorized** production Cloudflare deploy.  
**Do not execute production deploy, DNS, or secret upload in this phase.**  
**Vercel remains the live production platform and primary rollback path.**

---

## Preconditions (before any FUTURE AUTH deploy)

1. Production KV + D1 IDs filled into `wrangler.production.jsonc` (no placeholders).  
2. Argon2 production Worker deployed and bindable as `kashmiriloom-argon2`.  
3. Secrets inventory configured on the Worker (names only checklist completed by a human).  
4. `MONGODB_URI` points at DB `kashmiriloom` (not preview).  
5. `PREVIEW_STAGING_GUARD` **not** set.  
6. Razorpay mode/keys match authorized policy (live checkout still blocked in code today).  
7. Dark hostname or workers.dev for smoke **without** moving canonical DNS.  
8. Vercel still serving the public domain.

---

## A. Local build (safe anytime)

```bash
pnpm exec tsc --noEmit
pnpm cf:build
# Produces .open-next/worker.js and assets
```

Optional preview-config dry-run (does **not** upload):

```bash
pnpm exec wrangler deploy --dry-run
```

---

## B. Production configuration validation (FUTURE AUTH)

```bash
# After real KV/D1 IDs are in wrangler.production.jsonc:
pnpm exec wrangler deploy -c wrangler.production.jsonc --dry-run
```

Confirm bindings list shows prod KV/D1/Argon2/self-reference — not preview IDs.

---

## C. Deploy Worker (FUTURE AUTH — do not run now)

```bash
pnpm cf:build
pnpm exec wrangler deploy -c wrangler.production.jsonc
# Record version id from CLI output / dashboard
pnpm exec wrangler deployments list --name kashmiriloom --json
```

Alternative OpenNext path (only if configured to use production wrangler):

```bash
# Prefer explicit -c wrangler.production.jsonc to avoid deploying preview
```

---

## D. Resource verification (FUTURE AUTH)

```bash
pnpm exec wrangler kv namespace list
pnpm exec wrangler d1 list
pnpm exec wrangler deployments list --name kashmiriloom
# Argon2:
pnpm exec wrangler deployments list --name kashmiriloom-argon2
```

Dashboard: bindings, secrets **names**, observability.

---

## E. Smoke tests (FUTURE AUTH — dark host)

Against the Worker URL **before** DNS cutover:

1. `GET /` and `/shop` → 200 HTML  
2. `GET /products/<active-slug>` → completed product HTML (not stuck Suspense)  
3. Admin login (staging-safe admin)  
4. Customer register/login (use test email domain)  
5. Rate limit: confirm CF IP path (not shared `unknown` bucket)  
6. Webhook endpoint returns 400/503 as expected without valid signature (no live payment)  
7. Confirm **no** writes intended for preview DB  

Do **not** run live Razorpay capture unless separately authorized.

---

## F. Version verification

```bash
pnpm exec wrangler deployments list --name kashmiriloom --json
# Expect 100% on the intended version_id
```

---

## G. Rollback

### Preferred while DNS still on Vercel

1. Leave DNS on Vercel — users unaffected.  
2. Fix or delete the dark Worker version as needed.  
3. No customer impact.

### After a mistaken Worker deploy (still no DNS change)

```bash
# FUTURE AUTH — roll Worker traffic to previous version via dashboard
# or wrangler rollback / versions deploy (use current Wrangler docs for exact subcommand)
pnpm exec wrangler deployments list --name kashmiriloom
```

### If DNS was switched to Cloudflare (separate authorization only)

1. **Immediate:** revert DNS to Vercel targets.  
2. Confirm site healthy on Vercel.  
3. Fix Worker offline.  
4. Re-point Razorpay webhook / OAuth / `APP_URL` if they were changed with DNS.

### Data

Worker rollback does **not** roll back Mongo. Use Atlas restore runbook under separate authorization.

---

## H. What not to run in Phase 3.4

- `wrangler deploy -c wrangler.production.jsonc` (without dry-run)  
- `wrangler kv namespace create` / `d1 create` / `r2 bucket create`  
- `wrangler secret put` for production  
- DNS / route / custom domain changes  
- Disabling Vercel  
