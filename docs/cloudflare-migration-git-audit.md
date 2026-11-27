# Cloudflare migration Git audit

**Date:** 2026-11-19. Read-only. Nothing was staged, committed, pushed, or deleted.

Branch `main` tracks `origin/main` with no unpushed commits. The index is empty (`git diff --cached` produced no output). All migration work is uncommitted.

## 1. Status

`git status --short` shows 36 modified tracked files and a large untracked set. `git status --ignored --short` adds the ignored local trees below. Recent history:

| Commit | Subject |
| --- | --- |
| `985c531` | Give each shawl its own frame and keep the header clear of the page. |
| `c7cb514` | Show complete shawls and let product descriptions be formatted. |
| `b899d97` | fix-dep-error |
| `14efede` | _added cloudinary |
| `5d7a690` | `_` |

The fifth displayed commit is `5d7a690`. The repository has 18 commits. No Cloudflare Wrangler file is in `git ls-files`. The only committed environment file is `.env.example`, and it is unmodified.

The working-tree diff is 36 files, +3625 / −218 lines. Most of the line count is `pnpm-lock.yaml`.

## 2. Inventory

### Modified tracked files

`.gitignore`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `next.config.ts`, storefront and admin actions, checkout and webhook routes, catalogue and customer libraries, MongoDB, payments, rate limit, and the existing tests those changes touch.

`package.json` adds `wrangler` 4.159.0, `@opennextjs/cloudflare` 1.20.15, `argon2-wasm-edge`, `argon2id`, and the `cf:*` / preview scripts. `next.config.ts` sets `maxPostponedStateSize` to `25mb` and calls `initOpenNextCloudflareForDev()`.

### Untracked, and needed for the migration

- `wrangler.jsonc`, `wrangler.production.jsonc`, `open-next.config.ts`, `public/_headers`
- `.dev.vars.example`
- `scripts/argon2-production-worker/` (`worker.mjs`, `wrangler.jsonc`, `verify-caller.mjs`, `verify-caller.wrangler.jsonc`, `run-phase37a-verify.mjs`)
- `scripts/argon2-isolated-worker/` (`worker.mjs`, `wrangler.jsonc`)
- `scripts/argon2-node-worker-interop.mjs`
- `lib/customers/password-argon2-workers.ts`, `lib/customers/password-params.ts`
- `lib/catalogue/worker-image-measure.ts`, `lib/catalogue/client-index.ts`
- `lib/auth/preview-timing.ts`, `lib/customers/preview-auth-diag.ts`, `lib/mongodb-diag.ts`
- `lib/models/order-notification.ts`, `lib/orders/order-mailer.ts`, `lib/orders/paid-notification.ts`
- `app/api/preview/argon2-probe/route.ts`, `app/api/preview/invalidation-experiment/route.ts`
- OpenNext patch and preview scripts: `scripts/patch-opennext-middleware-manifest.mjs`, `scripts/patch-opennext-win-symlinks.mjs`, `scripts/win-materialize-symlinks.mjs`, `scripts/cf-cpu-profile.mjs`, `scripts/cf-load-levels.mjs`, `scripts/cf-probe-preview.mjs`, `scripts/isolate-preview-secrets.mjs`, `scripts/prepare-preview-staging-db.mjs`, `scripts/verify-preview-db-isolation.mjs`, `scripts/verify-preview-mongo-permissions.mjs`
- Tests: `tests/catalogue-header-index.test.ts`, `tests/customer-argon2-params.test.ts`, `tests/measure-image-workers.test.ts`, `tests/order-notifications.test.ts`, `tests/payment-cache-invalidation.test.ts`, `tests/preview-client-address.test.ts`, `tests/preview-db-isolation.test.ts`, `tests/preview-mongo-pool.test.ts`
- `docs/*.md`, including this audit, plus many captured `.json`, `.txt`, `.html`, and `.jsonl` artifacts

### Present on disk and ignored

`.env`, `.next/`, `.open-next/`, `.wrangler/`, `node_modules/`, `next-env.d.ts`, `tsconfig.tsbuildinfo`.

`.env.local`, `.env.production`, `.dev.vars`, and `scripts/argon2-production-worker/.dev.vars` are covered by ignore rules and are not on disk.

## 3. Classification

### A. Safe to commit

Source and tests that implement the migration, Wrangler config with no secret values, worker source, placeholder examples, and the markdown reports.

- All modified application, library, and test files listed in the status except the build files in section B
- `.gitignore`
- `wrangler.jsonc`, `wrangler.production.jsonc` (`EMAIL_FROM` is the sender address `support@kashmiriloom.com`, not a credential)
- `open-next.config.ts`, `public/_headers`
- Argon2 worker and caller source, and both worker Wrangler configs
- `scripts/argon2-node-worker-interop.mjs`
- New `lib/` and `app/api/preview/` source files listed above
- New unit tests, including `tests/order-notifications.test.ts` (its `rzp_test_` string is letters only)
- `.dev.vars.example` (placeholders: `USER:PASSWORD`, `replace-with-…`, `rzp_test_replace_me`)
- Markdown reports under `docs/` except the two called out in B

### B. Review before commit

- `package.json`, `pnpm-lock.yaml` (+2879 lines), `pnpm-workspace.yaml`, `tsconfig.json`, `next.config.ts`
- Preview and phase scripts that probe, mutate, or call providers: the `scripts/phase2d-*.mjs`, `scripts/phase2e-*.mjs`, `scripts/phase2f-*.mjs`, and `scripts/phase31-*.mjs` files, plus `scripts/cf-*.mjs`, `scripts/prepare-preview-staging-db.mjs`, `scripts/verify-preview-*.mjs`, `scripts/isolate-preview-secrets.mjs`, and the OpenNext patch scripts
- Generated or captured artifacts: `.open-next-dry-preview/`, `cpu-profile-phase2b.txt`, `load-levels-phase2b.txt`, `wrangler-tail-phase2b.jsonl`, and the non-markdown files under `docs/` (build logs, JSON captures, HTML dumps, `docs/phase2e-tail-shop.jsonl`)
- `docs/preview-atlas-db-user.md` names the preview Atlas user and cluster host. The password in the sample is the word `PASSWORD`.
- `docs/phase3-5-resource-provisioning-report.md` and `docs/phase3-2-preview-deploy.json` contain email addresses
- `docs/cloudflare-migration-git-audit.md` can be committed with the other reports after this review

Do not `git add docs` or `git add scripts` as a whole. That would take section C with them.

### C. Never commit

- `.env` — present, ignored, and holds non-placeholder values for admin, Cloudinary, Razorpay, Google, Resend, Upstash, and `APP_URL`. `EMAIL_FROM` is placeholder-shaped. The first line is a single assignment whose text contains both `CLOUDINARY_API_SECRET` and `ADMIN_EMAIL`, so that line is malformed. `MONGODB_URI` is not its own key. No value is recorded here.
- `.env.local`, `.env.production`, and every `.dev.vars` — ignored. Not present.
- `docs/phase2f-razorpay-manual.json` and `scripts/phase2f-standard-checkout.html` — each contains an `rzp_test_` value whose suffix is 14 characters and includes digits. That is a real test key id, not a placeholder.
- `.open-next/`, `.wrangler/`, `node_modules/`, and `*.pem` — already ignored. Do not force-add them.

## 4. Secret scan

Scanned the unstaged diff, untracked text files up to 2 MB, the two large logs, and the generated `worker.js`. No values are printed.

| Location | Result |
| --- | --- |
| Unstaged diff | One `rzp_live_` match, in `tests/payments.test.ts`. The line is placeholder-shaped and is not an added credential |
| Untracked source and docs under 2 MB | Real-looking test key ids only in the two section C files. `.dev.vars.example` matched only because its URI uses `USER:PASSWORD` |
| `wrangler-tail-phase2b.jsonl` (15 MB) and `docs/phase2e-tail-shop.jsonl` (30 MB) | No credential URI, live key, test key, bearer token, or email match |
| `.open-next-dry-preview/worker.js` | Three URI-shaped strings. Two are shorter than 26 characters. One is 97 characters, includes the documented preview cluster host, and contains placeholder words |
| Git history, 18 commits | `mongodb://`, `mongodb+srv://`, `rzp_live_`, and `rzp_test_` appear only in `7cd9d4c` (`firstcommit`), in `.env.example`, prefix checks, error text, and payment tests. No `BEGIN PRIVATE KEY`, `ARGON2_SERVICE_SECRET=`, `sk_live_`, or `AKIA` |
| `.env` history | No commit has ever added `.env`, `.env.local`, or `.dev.vars` |

## 5. Committed versus uncommitted

| Already in Git | Uncommitted |
| --- | --- |
| `.env.example` only, unchanged | Every Wrangler file, OpenNext config, worker, migration source edit, test, and `docs/` tree |
| No `wrangler.jsonc` | Production and preview configs |
| Ignore rules do not yet mention Cloudflare | The `.gitignore` addition is modified and unstaged |

## 6. Ignore gaps

Current rules correctly ignore `.env*`, with `!.env.example`, and ignore `.open-next`, `.wrangler`, `.dev.vars`, `.dev.vars.*`, with `!.dev.vars.example`, plus `cloudflare-env.d.ts` and `*.pem`.

Not ignored, so a broad `git add -A` would pick them up:

- `.open-next-dry-preview/`
- `wrangler-tail-phase2b.jsonl`
- `cpu-profile-phase2b.txt` and `load-levels-phase2b.txt`
- Captured logs and JSON under `docs/`
- The two Razorpay capture files in section C

## 7. Staging groups

1. Ignore rules and Wrangler/OpenNext config that contain no secrets.
2. Application source, worker source, and unit tests.
3. Markdown reports, excluding `docs/preview-atlas-db-user.md` and `docs/phase3-5-resource-provisioning-report.md` until the cluster host and emails are accepted.
4. `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, and `next.config.ts` after a dependency review.
5. Leave section C, generated bundles, tails, and captured JSON/HTML unstaged.

## 8. Commands to run later

These were not executed.

```powershell
git add -- .gitignore wrangler.jsonc wrangler.production.jsonc open-next.config.ts public/_headers .dev.vars.example
git add -- app lib components tests scripts/argon2-production-worker scripts/argon2-isolated-worker scripts/argon2-node-worker-interop.mjs
git add -- docs/*.md
git restore --staged -- docs/preview-atlas-db-user.md docs/phase3-5-resource-provisioning-report.md
git add -- package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json next.config.ts
git diff --cached --stat
git status --short
```

Do not run `git add -A`, `git add docs`, or `git add scripts`. Before any commit, confirm the staged diff does not list `.env`, `.dev.vars`, `docs/phase2f-razorpay-manual.json`, `scripts/phase2f-standard-checkout.html`, `.open-next-dry-preview`, or a tail log.
