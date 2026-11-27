# Phase 3.11 — Deployment Reconciliation and Private Access

**Date:** 2026-11-19. Read-only. No version was promoted. No secret value was read. No source file, Wrangler config, DNS record, route, Vercel project, or database was changed.

A dry-run of `wrangler versions deploy … --dry-run` printed `--dry-run: exiting`. `deployments status` afterward was still 100% `6cd683be-2d53-4cfe-b282-7113f9ea8150`.

**Verdict: NOT READY.**

Promotion would add `EMAIL_FROM` and `RAZORPAY_WEBHOOK_SECRET`, and it would also switch the live Razorpay key id and key secret to values saved on 19 November. The script etag is not the etag of the running version. Those are review blockers, not a command to run.

---

## 1. Evidence

Commands, all with `-c wrangler.production.jsonc` unless noted:

- `wrangler deployments status` and `deployments list`
- `wrangler versions list`
- `wrangler versions view --json` for the active version, the newest version, and selected earlier versions. Output was reduced to ids, messages, binding names and types, resource ids, compatibility, migration tag, handlers, and script etag. Plain text was retained only for `NEXTJS_ENV` and `EMAIL_FROM`.
- `wrangler versions deploy 7a02b4af-0050-439d-bf14-d9aed975d2be@100 --dry-run --yes`
- `wrangler versions deploy --help` and `wrangler rollback --help`

`versions list` returns the ten newest versions. The newest id is still `7a02b4af-…`. Nothing newer was uploaded during this inspection.

---

## 2. Why the newer version has no traffic

A Worker Version and a Deployment are different records.

| Record | What it does |
| --- | --- |
| Version | Stores a script etag, bindings, and annotations. `triggered_by` on both compared versions is `version_upload`. `source` is `dash`. |
| Deployment | Assigns a percentage of traffic to a version id. |

The only deployment at 100% is version number 8, `6cd683be-…`, created 2026-11-17T13:27:01.770Z, deployment message `Deployed version 6cd683be`. Versions 9 through 15 were uploaded from the dashboard and have no deployment row. `metadata.has_preview` is false on both the active and the newest version, so they were not given a preview URL either.

Uploading a version does not publish it. On 17 November the dashboard uploads for `MONGODB_URI` were followed within a few seconds by deployment rows. The 19 November uploads were not. This inspection cannot see which dashboard control was used. It can see that no traffic assignment exists for `7a02b4af-…`.

---

## 3. Active versus newest version

| | Active `6cd683be-…` | Newest `7a02b4af-…` |
| --- | --- | --- |
| Version number | 8 | 15 |
| Created | 2026-11-17T13:27:01Z | 2026-11-19T07:37:22Z |
| Annotation | Updated secret: `MONGODB_URI` | Updated secret: `RAZORPAY_KEY_SECRET` |
| Traffic | 100% | none |
| Preview | false | false |
| Script etag | `8bffca2e97e98cdcd0fc2c234c829afc38e98fcb818cb82ee0c444b85ba0348c` | `8de80e8022dae29bb9976a5602e5dec41f523793d86d185bd09259963c6a1d11` |
| Handlers | `fetch` | `fetch` |
| Named classes | `BucketCachePurge`, `DOQueueHandler`, `DOShardedTagCache` | same three |
| Compatibility date | `2025-10-08` | `2025-10-08` |
| Compatibility flags | `nodejs_compat`, `global_fetch_strictly_public` | same |
| Usage model | `standard` | `standard` |
| Migration tag | `v1` | `v1` |
| `NEXTJS_ENV` | plain text `production` | plain text `production` |
| `EMAIL_FROM` | absent | plain text `support@kashmiriloom.com` |
| `RAZORPAY_WEBHOOK_SECRET` | absent | `secret_text`, value not read |
| Binding count | 24 | 26 |

Bindings that match by name, type, and target:

- `ARGON2_HASHER` → service `kashmiriloom-argon2`
- `WORKER_SELF_REFERENCE` → service `kashmiriloom`
- `NEXT_INC_CACHE_KV` → `5b589316e16948a5bf799c569671a6c5`
- `NEXT_TAG_CACHE_D1` → `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`
- `NEXT_CACHE_DO_QUEUE` → namespace `fe0a413507c24ccbabe961530b9e7b3f`, class `DOQueueHandler`
- `ASSETS`
- Secret names present on both: `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `APP_URL`, `ARGON2_SERVICE_SECRET`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_CLOUD_NAME`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MONGODB_URI`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_MODE`, `RESEND_API_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `UPSTASH_REDIS_REST_URL`

`PREVIEW_STAGING_GUARD` is absent from both. No routes are part of these version records. `workers_dev` was not turned on.

### Versions between them

| Version | Created (UTC) | Message | Script etag prefix |
| --- | --- | --- | --- |
| `3bed2f2c-…` | 2026-11-19T06:45:55Z | Add variable: `EMAIL_FROM` | `8de80e8022dae29b` |
| `f03dacd7-…` | 2026-11-19T06:50:24Z | Add variable: `RAZORPAY_WEBHOOK_SECRET` | not fetched |
| `8e41b074-…` | 2026-11-19T06:52:34Z | Deleted variable binding `RAZORPAY_WEBHOOK_SECRET` | `8de80e8022dae29b` |
| `f385b74d-…` | 2026-11-19T06:57:50Z | Add variable: `RAZORPAY_WEBHOOK_SECRET` | not fetched |
| `18efb057-…` | 2026-11-19T06:58:59Z | Updated secret: `RAZORPAY_WEBHOOK_SECRET` | not fetched |
| `5dfe521f-…` | 2026-11-19T07:36:34Z | Updated secret: `RAZORPAY_KEY_ID` | not fetched |
| `7a02b4af-…` | 2026-11-19T07:37:22Z | Updated secret: `RAZORPAY_KEY_SECRET` | `8de80e8022dae29b` |

Earlier fingerprint check:

| Versions | Etag prefix | What changed |
| --- | --- | --- |
| `b88e1d75-…` (number 1) and `42783eb4-…` (number 3) | `0b17536a7f3b84db` | Secret updates did not change the etag |
| `d935f358-…` (number 7) and `6cd683be-…` (number 8) | `8bffca2e97e98cdc` | Etag changed at `Add variable: MONGODB_URI`, then stayed for the secret update |
| `3bed2f2c-…`, `8e41b074-…`, `7a02b4af-…` | `8de80e8022dae29b` | Etag changed at `Add variable: EMAIL_FROM`, then stayed while the webhook binding was deleted and Razorpay secrets were updated |

Secret-only updates preserved the etag. The etag changed when a plain-text variable was added. This inspection did not download the module, so it cannot tell a real script edit from an etag that also covers plain-text bindings. Promotion must be treated as **not proven code-identical**.

---

## 4. What promotion would change

`wrangler versions deploy` assigns traffic to an existing version. The dry-run fetched the current deployment and the selected version, then exited. It did not upload `.open-next` and did not print a migration step.

Using `wrangler deploy -c wrangler.production.jsonc` is a different operation. That command uploads the local bundle and can apply migrations from the local file. It is not the reconciliation command.

If `7a02b4af-…` were given 100% traffic, the running isolate would change as follows.

| Change | Intended? |
| --- | --- |
| Add `EMAIL_FROM=support@kashmiriloom.com` | Yes, this is the gap found in Phase 3.10 |
| Add `RAZORPAY_WEBHOOK_SECRET` as a secret | Yes, as a name. The value was not read |
| Replace `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` with the values stored on versions `5dfe521f-…` and `7a02b4af-…` | Not proven. The names already exist on the active version. The values were updated in undeployed versions and were not compared |
| Replace `RAZORPAY_WEBHOOK_SECRET` after it was deleted and added again | The newest version has the secret. The active version does not. The value was not read |
| Script etag `8bffca2e…` to `8de80e80…` | Unverified. Handlers, class names, compatibility, assets flags, and migration tag `v1` match. The module bytes were not compared |
| Durable Object code | Same namespace and migration tag. `versions deploy` can still reload Durable Object code when the module differs. The `--durable-objects-code-update-mode` flag exists because of that. No mode was chosen |
| KV, D1, service bindings, `workers_dev`, routes | No name or id change was visible. Promotion does not attach the routes commented out in the local file |
| New Durable Object migration | Not indicated. Tag remains `v1` |

`wrangler secret list` is not the running configuration. It agrees with the newest version, which has the webhook secret, while the version at 100% does not.

---

## 5. Proposed command and rollback

Do not run these until the etag and the Razorpay value changes are accepted.

Candidate promotion, from the repository root:

```powershell
pnpm exec wrangler versions deploy 7a02b4af-0050-439d-bf14-d9aed975d2be@100 -c wrangler.production.jsonc --message "Assign traffic to the dashboard version that contains EMAIL_FROM and RAZORPAY_WEBHOOK_SECRET"
```

Omit `--yes` so Wrangler stops for confirmation. Do not add `--durable-objects-code-update-mode` until the module difference is understood. Do not substitute `wrangler deploy`.

Immediately after, `wrangler deployments status -c wrangler.production.jsonc` must show 100% `7a02b4af-…` and must not show a new route. A status-only request to `https://kashmiriloom.kashmiriloom.workers.dev/` must remain 404.

Rollback to the version that is serving today:

```powershell
pnpm exec wrangler rollback 6cd683be-2d53-4cfe-b282-7113f9ea8150 -c wrangler.production.jsonc --message "Restore the 17 November version"
```

Rollback assigns traffic back. It does not delete `7a02b4af-…`. It also does not undo a Durable Object migration. Tag `v1` is already present on both versions, so this promotion is not expected to create a new migration. It can still reload Durable Object isolates if the module differs.

---

## 6. Private access

Both versions have `has_preview: false`. There is no version preview URL to open. `workers.dev` stays off. No route or custom domain should be added.

| Option | Reaches the deployed isolate? | Decision |
| --- | --- | --- |
| `workers.dev` or a public route | Yes, and it publishes the storefront | Rejected |
| Version preview URL | Would require turning preview on. `has_preview` is false. Preview URLs are an extra hostname | Rejected |
| `wrangler dev --remote` on `wrangler.production.jsonc` | No. It runs the local `.open-next` bundle with remote bindings and can read or write production KV, D1, Durable Objects, and MongoDB | Rejected |
| `wrangler dev --remote` of a tiny caller that is not deployed | Yes. A service binding to `kashmiriloom` invokes the deployment at 100%, which today is `6cd683be-…`, not `7a02b4af-…` | Only acceptable design |
| Tail | Logs only. It does not invoke the Worker | Not a test path |

The caller used for the hasher (`scripts/argon2-production-worker/verify-caller.wrangler.jsonc`) binds `ARGON2_HASHER` directly and has `workers_dev: true`. Deploying that file would publish a caller. It also never enters `kashmiriloom`, so it does not prove the main Worker’s binding.

### Argon2 through the main Worker

There is no production route that only exercises `ARGON2_HASHER`. `/api/preview/argon2-probe` returns 404 unless `PREVIEW_STAGING_GUARD=1`. That flag is absent and must stay absent.

On the Worker, `customerPasswordMatches` uses `password-argon2-workers.ts` when `OPEN_NEXT_ORIGIN` is set. `loginCustomer` always calls that check. For an email that is not in MongoDB it still calls the hasher, because a missing hash is replaced with a placeholder hash. It does not call `openCustomerSession` when the password does not match. It does call `consumeLimit` first, and it does call `connectToDatabase` and `Customer.findOne`.

So the smallest existing Argon2 test is not read-only. One private `POST` to the login route, with an email that is not a customer and a password of 10 to 200 characters, will:

- increment the production Upstash counter for that IP and email
- read MongoDB
- call `ARGON2_HASHER` on the deployed `kashmiriloom` isolate with `ARGON2_SERVICE_SECRET` from that same isolate
- write no `CustomerSession` when the lookup misses

The caller must be local only: `workers_dev: false`, no routes, bind `127.0.0.1`, and it must never be deployed. It should call one fixed path, refuse to forward an arbitrary URL, and print status and timing only. It must not print the password, the hash, or `ARGON2_SERVICE_SECRET`. This design is not implemented. Creating that caller is a later change and was not done here.

A route that hashes a fixed password and returns only `ok` plus the parameter prefix would be read-only with respect to MongoDB and Upstash. Adding it changes the script and needs its own deploy. It is not part of this reconciliation.

### Read-only versus mutating

| Test | Through the deployed Worker | Writes |
| --- | --- | --- |
| Invalid webhook signature | `receiveWebhook` returns 400 before `connectToDatabase` when a secret exists. On today’s version the secret is missing, so the same route returns 503 before the database | No order write |
| Login for an email that is not a customer | Argon2 path above | Upstash counter and a MongoDB read. No session |
| Catalogue `GET` | Reads products. OpenNext may fill KV, D1, and the Durable Object queue | Cache writes, not customer rows |
| Login success | `openCustomerSession` inserts `CustomerSession` | Production session row |
| Registration | Inserts a customer | Production customer row |
| Password reset for a real customer | Deletes unused reset rows, inserts `PasswordReset`, and sends mail | Production rows and an email |
| Checkout | Creates or updates an order and can reserve stock | Production order and inventory |
| Webhook with a valid signature | May fetch the payment and settle or fail an order, then insert `WebhookEvent` | Production payment state |
| Admin login | Reads `Admin` and increments Upstash. Success stores an iron-session cookie, not a MongoDB session | Rate-limit write. A successful call mints an admin cookie |

There is no separate test database on this Worker. `MONGODB_URI` selects the production database. “Isolated” data still means rows in that database. Prefer an email that does not exist until a session or order test is separately approved. Do not send `payment.captured` for a real order. Do not send a password-reset message.

---

## 7. Approvals required

| Approval | Needed before |
| --- | --- |
| Accept the script etag change, or compare the two modules without printing them | Any promotion |
| Accept that `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` on the newer version replace the values now serving, without those values being printed | Any promotion |
| Choose the Durable Object update mode if the modules differ | The `versions deploy` command |
| Create an undeployed local caller with `workers_dev: false` | Any private invocation |
| One Upstash increment and one MongoDB read of a non-customer email | The Argon2 login probe |
| Cache fills in production KV, D1, and `DOQueueHandler` | A catalogue read through the Worker |
| Insert and later remove a named test `CustomerSession` | A successful customer login |
| Insert a named test customer | Registration |
| Send one email | Resend, including password reset |
| Create a test order or change stock | Checkout |
| Deliver a signed webhook | Anything beyond the invalid-signature 400/503 path |

Promotion and the private caller are separate approvals. Testing Argon2 on today’s isolate does not require promotion. Testing `EMAIL_FROM` or the webhook secret does.

---

## 8. Verdict

**NOT READY.**

The traffic gap is explained: versions 9–15 were uploaded and never assigned a deployment. Compatibility, migration tag `v1`, and the production bindings match. The candidate command is `versions deploy` of `7a02b4af-…` at 100%, with rollback to `6cd683be-…`.

That command is not ready to approve. The newest script etag differs from the running etag, and the undeployed lineage also replaces the Razorpay key id and key secret. Neither difference was byte-compared or value-compared. No private caller was added, and no deployment was started.
