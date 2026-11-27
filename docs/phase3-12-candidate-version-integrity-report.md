# Phase 3.12 — Candidate Version Integrity

**Date:** 2026-11-19. Read-only. Traffic was checked after the reads and is still 100% on `6cd683be-2d53-4cfe-b282-7113f9ea8150`. No secret value was printed. No file except this report was written.

**Verdict: NOT SAFE FOR DEPLOYMENT REVIEW.**

Cloudflare’s hashed script content differs between the active version and the candidate. The module bytes of the active version cannot be downloaded, so the source difference is **UNVERIFIED**. Razorpay mode is also **UNVERIFIED**. Those two gaps block a promotion review.

---

## 1. What can be inspected

Wrangler 4.159.0 and the Cloudflare API expose this split:

| API | What it returns | Used |
| --- | --- | --- |
| `GET /accounts/{account}/workers/scripts/kashmiriloom/versions/{id}` | Version metadata. `resources.script.etag` is documented as hashed script content. Bindings are names and types. Secret bindings do not include `text` | Active and candidate |
| `GET .../versions/{id}/content` and `.../content/v2` | The same JSON metadata, not the module. HTTP 200, about 4.6 KB, `application/json`. `Accept: multipart/form-data` did not change that | Both version ids |
| `GET .../content/v2` | Multipart module bytes for the **latest** version, not the deployment at 100%. Response `etag` was the candidate etag. `x-version-id` and `?version_id=` did not select the active version | Candidate bytes only |
| `GET .../settings` | Latest bindings and compatibility, not the deployment at 100%. It includes `EMAIL_FROM` and `RAZORPAY_WEBHOOK_SECRET` | Latest configuration only |
| `GET .../script-settings` | Non-versioned settings: logpush, tail consumers, observability | Live script settings |
| `wrangler deployments status -c wrangler.production.jsonc` | Traffic assignment | Still `6cd683be-…` |

Account `1932ff1e31ef461c9381447e8afc936a`, script `kashmiriloom`. There is no documented per-version module download in this Wrangler build.

---

## 2. Module bytes

**Comparison of the two modules: UNVERIFIED.**

The candidate body was downloaded because `content/v2` returned etag `8de80e8022dae29bb9976a5602e5dec41f523793d86d185bd09259963c6a1d11`, which is the candidate’s script etag, not the active one.

| Candidate artifact | Value |
| --- | --- |
| Entrypoint | `worker.js` (`cf-entrypoint`) |
| Handlers header | `fetch` |
| Modules | 1, named `worker.js` |
| Module size | 19,540,108 bytes |
| Module SHA-256 | `fdea8753565a804280bb07aab87eaf0a813d69d7f494714211ea72d5e0288d5e` |
| Multipart body size | 19,540,359 bytes |

The active version’s etag is `8bffca2e97e98cdcd0fc2c234c829afc38e98fcb818cb82ee0c444b85ba0348c`. No request returned a body with that etag. Its module size and SHA-256 are **UNVERIFIED**. The source was not printed or saved.

The etag is not the SHA-256 of `worker.js`. Cloudflare still documents `resources.script.etag` as hashed script content. The two etags differ, so the hashed content differs. Earlier secret-only versions kept a stable etag, and the etag changed when `EMAIL_FROM` was added. This pass did not repeat every historical etag. It does reconfirm that the active and candidate etags are different while their handler lists match.

A line-level code diff is **UNVERIFIED**.

---

## 3. Metadata that matches

Both version objects:

| Field | Active `6cd683be-…` | Candidate `7a02b4af-…` |
| --- | --- | --- |
| Number | 8 | 15 |
| Entry handlers | `fetch` | `fetch` |
| Named exports | `BucketCachePurge`, `DOQueueHandler`, `DOShardedTagCache`, each handler `class` | same |
| Compatibility date | `2025-10-08` | `2025-10-08` |
| Compatibility flags | `nodejs_compat`, `global_fetch_strictly_public` | same |
| Usage model | `standard` | `standard` |
| Migration tag | `v1` | `v1` |
| Runtime keys | `assets`, `compatibility_date`, `compatibility_flags`, `migration_tag`, `usage_model` | same |
| Assets | `serve_directly` true, `raw_run_worker_first` false, base path `/`, header version 2, raw headers 67 bytes | same, raw headers equal |
| Binding count | 24 | 26 |

Service, KV, D1, and Durable Object bindings that exist on both are unchanged by name and target: `ARGON2_HASHER` → `kashmiriloom-argon2`, `WORKER_SELF_REFERENCE` → `kashmiriloom`, KV `5b589316e16948a5bf799c569671a6c5`, D1 `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`, Durable Object namespace `fe0a413507c24ccbabe961530b9e7b3f` class `DOQueueHandler`. `NEXTJS_ENV` is plain text `production` on both.

`GET /settings` for the latest configuration reports the same compatibility date and flags, `usage_model` `standard`, `logpush` false, and observability enabled at head sampling `0.05`. `GET /script-settings` matches that observability block. Those settings endpoints are not a second copy of the active deployment.

---

## 4. Code versus configuration

Configuration differences visible without secret values:

| Binding | Active | Candidate |
| --- | --- | --- |
| `EMAIL_FROM` | absent | plain text, classified `expected_sender` (`support@kashmiriloom.com`). The text was not printed again |
| `RAZORPAY_WEBHOOK_SECRET` | absent | `secret_text`. Fields are `name` and `type` only |

No other binding name, type, or resource id differed.

Not configuration-only:

| Item | Result |
| --- | --- |
| Script etag | Different. Documented as hashed script content |
| Module bytes | **UNVERIFIED** for the active version, so the code delta cannot be shown |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Same metadata on both versions: `secret_text` with no `text` field. Version messages after the active deployment say `Updated secret: RAZORPAY_KEY_ID` and `Updated secret: RAZORPAY_KEY_SECRET`. The values themselves are **UNVERIFIED** |
| `RAZORPAY_MODE` | Present on both as `secret_text` with no `text` field. The API does not return it. Mode is **UNVERIFIED**. It was not read from a local env file |
| `RAZORPAY_KEY_ID` prefix | **UNVERIFIED**. No value was returned, so `rzp_test_` versus `rzp_live_` cannot be checked |

The application still rejects a live mode and a `rzp_live_` key id in `readTestCheckoutConfig`. That is source behavior, not evidence of the stored value.

---

## 5. Unexpected changes

Expected if the candidate were promoted: add `EMAIL_FROM` and add `RAZORPAY_WEBHOOK_SECRET`.

Not shown to be safe:

1. Hashed script content changed. The code difference is **UNVERIFIED**.
2. Razorpay key id and key secret were updated on the candidate lineage. Whether those values differ from the running version is **UNVERIFIED**.
3. Razorpay mode was not verifiable.

No unexpected binding target, compatibility flag, asset setting, handler, or migration tag appeared.

---

## 6. Migration v1 and promotion

`wrangler versions deploy` in Wrangler 4.159.0 posts only this body to `/deployments`:

- `strategy: "percentage"`
- the selected version id and percentage
- an annotation message
- `code_update_strategy`

It does not send `migrations`. Both versions already carry migration tag `v1`. Promotion does not upload a new migration and does not create another `new_sqlite_classes` step. Tag `v1` would not be applied a second time by this command.

The default Durable Object code update strategy, when the flag is omitted, is `deferred` with `max_delay` 300 seconds. Wrangler sends that on `versions deploy` and on `rollback`. If the hashed script content differs, Durable Object classes in the new module can replace the running class code within five minutes. That reloads code. It does not migrate storage again. Existing Durable Object, KV, and D1 data stay where they are.

`versions deploy` then patches non-versioned settings from the local Wrangler file when any of logpush, tail consumers, or observability is set. `wrangler.production.jsonc` sets observability, so a real run would patch it. The live script settings already have observability enabled at `0.05`, logpush false, and no tail consumers. The patch does not add routes or turn on `workers.dev`. This investigation did not run it.

`wrangler deploy` remains a different command. It would upload the local bundle and can apply migrations from the local file. It is not a promotion of `7a02b4af-…`.

---

## 7. Rollback limits

`wrangler rollback 6cd683be-2d53-4cfe-b282-7113f9ea8150 -c wrangler.production.jsonc` creates another deployment at 100% on that version. It uses the same `code_update_strategy` default. Wrangler’s own warning states that rollback replaces the current deployment across deployed triggers and does not roll back bound Durable Object, D1, R2, or KV resources. The local project is unchanged.

If secrets differ from the target version, the deployment API can reject the rollback until it is retried with force. Wrangler then lists the changed secret names and asks for confirmation. `--yes` accepts that prompt’s default. Rollback therefore can remove `EMAIL_FROM` and `RAZORPAY_WEBHOOK_SECRET` and restore the older Razorpay secret values only after that confirmation. It cannot undo data already written to MongoDB, KV, D1, or a Durable Object. It also cannot undo a migration, but this promotion would not send one.

Rollback is not a byte-level undo of an unknown script difference until the older module is what the deferred code update loads. The older module bytes are **UNVERIFIED** here.

---

## 8. Verdict

**NOT SAFE FOR DEPLOYMENT REVIEW.**

The candidate adds the two expected configuration names, and compatibility, handlers, assets, bindings targets, and migration tag `v1` match. The hashed script content does not match, the active module cannot be downloaded for comparison, and Razorpay mode and key values are not visible through the API. Promotion must stay unauthorized.
