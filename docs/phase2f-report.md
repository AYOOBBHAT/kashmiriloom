# Phase 2F — Cache Components / Worker Hang + Production-Readiness

**Verdict: NO-GO for Phase 3** (real Razorpay Test Mode card capture still needs a human; hang fix shipped)

Production (Vercel) untouched. DNS unchanged. Staging MongoDB `kashmiriloom-preview` only. Razorpay **TEST** only. Password hashing unchanged. Catalogue reconnect budgets preserved. Cache Components / PPR left enabled. No broad root-layout revalidation restored.

### Exact deployed Worker versions

| When | Version ID |
| --- | --- |
| Prior Phase 2F baseline | `817be893-ef60-4cd5-aad1-c432e5288bd4` |
| Experiment harness (API + mode gate) | `517b803e-…` / `fdc99296-…` |
| **Current (tag-only fix)** | **`3778c14b-550b-4d9a-80e9-9c258293189b`** |

Evidence: `docs/phase2f-invalidation-map.md`, `docs/phase2f-inv-*.json`, `docs/phase2f-cache-eventual.json`, `docs/phase2f-catalogue-concurrency.json`, plus prior Razorpay/Resend JSON from earlier 2F work.

---

## 1. Admin post-save hang — root cause

### Not the cause

- Admin session sealing / iron-session cookie loss
- MongoDB write failure (writes completed; markers persisted)
- Cache Components `setTimeout()` warning alone (correlated noise, not the deciding signal)

### Cause (evidence)

After a successful product mutation, **`revalidatePath("/shop")` (+ product/collection paths)** schedules Cloudflare **waitUntil / ISR regeneration**. That regeneration re-enters `"use cache"` catalogue fills; Workers then cancel hung requests (`code had hung`, `"use cache" took too long during prerendering`, ISR timeout after 6 retries). Follow-up `GET /admin`, edit, and `/shop` share the poisoned isolate.

Wrangler tail (prior pass): product **POST Ok** → immediate **GET /admin**, **`…/edit?saved=updated`**, **`/shop`** canceled as Worker hangs.

### Invalidation dependency map

See `docs/phase2f-invalidation-map.md`. One product update (`mode=full`, pre-fix) ran:

1. Mongo write  
2. `updateTag("catalogue")` (all tagged `"use cache"` catalogue helpers)  
3. `revalidatePath("/shop")`  
4. `revalidatePath("/products/{slug}")`  
5. `revalidatePath("/collections/{category}")` + extras  

Tagged `"use cache"` consumers: `readProducts`, client header index, nav/categories, product description/images/variants, measure-images, collection routes.

### Controlled experiments (staging API)

Preview-only `POST /api/preview/invalidation-experiment` (guarded by `PREVIEW_STAGING_GUARD=1`) mutates the staging Nishat product then applies one mode:

| Mode | Mutation | Follow `/admin/login` | Follow `/shop` | Notes |
| --- | --- | --- | --- | --- |
| **A none** | ~1.5s OK | ~0.3s OK | ~2.1s OK | Marker visible (live read) |
| **B tag** (`revalidateTag("catalogue","max")`) | ~1.5s OK | ~0.2s OK | ~3.0s OK | Marker eventually on shop |
| **C paths** (`revalidatePath` only) | ~1.5s OK | ~0.2s OK | **hung 60s** | Isolates path ISR as the hang |
| **full** (tag + paths) | OK | OK | **hung 60s** | Same hang whenever paths run |

Pending work class: **path revalidation / ISR background regeneration** of `/shop` (and related), not session validation and not Mongo completion.

---

## 2. Fix

### Changes

| File | Change |
| --- | --- |
| `lib/catalogue/public-cache.ts` | `expirePublicCatalogue` / `revalidatePublicCatalogue` → `revalidateTag("catalogue", "max")` (SWR; no `updateTag`) |
| `app/admin/actions.ts` | Product save/archive: **tag-only** expiry; removed `revalidatePath` for shop/product/collections |
| `app/admin/category-actions.ts` | Category saves: **tag-only**; removed path revalidation |
| `tests/catalogue-visibility.test.ts` | Asserts tag-only policy (no layout/`revalidatePath` on admin saves) |
| `app/api/preview/invalidation-experiment/route.ts` | Staging-only measurement harness (kept, gated) |

### Cache policy

Public catalogue still uses `"use cache"` + `cacheLife("minutes")`. After admin saves, SWR may serve briefly stale HTML while a background refresh runs; shop showed the new marker within a few seconds (`docs/phase2f-cache-eventual.json`). No broad layout invalidation.

### Before / after timing (representative)

| Step | Before (paths/full) | After (tag-only on `3778c14b`) |
| --- | --- | --- |
| Mutation | POST often Ok, then isolate poison | ~1.5–1.7s OK |
| Follow admin login | cancel / 1101 / 500 | ~0.2–0.3s 200 |
| Follow `/shop` | **60s hang / cancel** | ~0.3–0.7s 200 (repeats) |
| Repeated updates ×3 | unstable | **3/3 PASS** |

---

## 3. Regression (`3778c14b-…`)

| Check | Result |
| --- | --- |
| Mutation + tag invalidation → `/admin/login` | **PASS** |
| Product edit path availability (login page / public) | **PASS** (scripted Server Action forms still fragile after deploy due to stale `$ACTION` IDs on PPR shells — separate from hang) |
| `/shop` after save | **PASS** |
| Product + collection after save | **PASS** |
| Repeated updates ×3 | **PASS** |
| Catalogue concurrency 1 / 2 / 4 / 8 | **PASS** (all 200) |
| Eventual shop marker | **PASS** |

Mongo reconnect budgets unchanged (not re-broken by this fix).

---

## 4. Razorpay / Resend (unchanged from earlier 2F)

| Item | Status |
| --- | --- |
| Real gateway Test Mode Payment Link + order | Prepared (`KL-RR6VAW2Z37SRZ5UK` / `order_TzATZL…`) |
| Human Test Mode card capture | **Still required** (Checkout iframe); post-pay script: `phase2f-razorpay-after-manual.mjs` |
| Test-double settlement (Phase 2E) | Not re-claimed as real capture |
| Resend inbox (project mailbox) | **PASS** earlier this Phase 2F (`sent`, preview reset link, single-use) |

---

## 5. Remaining limitations

1. **Real Razorpay Test Mode capture** still needs a human at the Payment Link.  
2. **`revalidatePath` on public catalogue routes must stay off** on this Worker stack; checkout/order actions that still call path revalidation can reintroduce hangs under load.  
3. **`revalidateTag(..., "max")`** allows brief stale catalogue HTML (within existing minutes policy).  
4. Cache Components on Cloudflare still warn about `setTimeout`.  
5. OpenNext/workerd cross-request `"use cache"` dedupe hangs after blocking `updateTag` remain a platform risk (opennextjs-cloudflare#1464); SWR tag expiry avoids the worst path for admin saves.  
6. Scripted admin Server Actions can 400 with stale `$ACTION` IDs right after deploy (PPR-cached login/edit shells).

---

## 6. GO / NO-GO

**NO-GO for Phase 3** until a real Razorpay Test Mode `pay_…` is confirmed through webhook/idempotency on staging.

Admin post-save Worker hang: **root-caused and fixed** on Worker **`3778c14b-550b-4d9a-80e9-9c258293189b`**.

**Stop.** Phase 3 not started.
