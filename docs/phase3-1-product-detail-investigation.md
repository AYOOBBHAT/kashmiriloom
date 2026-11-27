# Phase 3.1 — Product Detail Suspense Investigation

**Date:** 2026-11-12  
**Worker:** `kashmiriloom-preview` / `3778c14b-550b-4d9a-80e9-9c258293189b`  
**Constraint:** Diagnosis only — **no fix implemented**, no deploy, no production data changes.

---

## Exact root cause

The stuck “Loading this shawl.” UI is **not** caused by bad staging catalogue data, image measurement, or tag invalidation itself.

It is caused by **prerendered product routes created via `generateStaticParams()`** for the six sample slugs. On this OpenNext Cloudflare preview, those prerendered/PPR holes **never finish streaming** `ProductDetail` (and metadata falls back to the generic “Shawl” title). Product slugs **outside** that static param list render correctly on the same Worker, same DB, same `"use cache"` / `catalogue` tag stack.

### Evidence

| Check | Result |
| --- | --- |
| Staging `nishat` document | `active: true`, `status: active`, 1 local image, no `previousSlugs` — `docs/phase3-1-nishat-doc.json` |
| `/shop` lists Nishat | **PASS** (`nishatListed: true`, no loading hang) — `docs/phase3-1-product-detail-diag.json` |
| `/collections/kani` lists Nishat | **PASS** |
| `/products/nishat` (sample / `generateStaticParams`) | title `Shawl · KashmiriLoom`, **no Price**, ~56 KB — incomplete |
| Other sample slugs (`dal-garden`, `zabarwan`, `gulab`, `sheen`) | Same incomplete pattern — `docs/phase3-1-product-sample-vs-dynamic.json` |
| `/products/kalamkari-1-19`, `/products/kani-1-18` (**not** in `generateStaticParams`) | Correct product titles, **Price present**, ~90 KB+ |
| Image measure on Workers | Skipped when `OPEN_NEXT_ORIGIN` is set (`lib/catalogue/worker-image-measure.ts`) — not the hang source |
| `x-nextjs-postponed` | `1` on both broken sample and working dynamic routes — PPR resume runs; sample resume does not complete body/metadata |
| Tag invalidation | Shop/collection refresh after tag invalidate still **PASS**; detail failure reproduces **without** a fresh mutation |

Code anchors:

```27:29:app/(store)/products/[slug]/page.tsx
export function generateStaticParams() {
  return sampleProductSlugs.map((slug) => ({ slug }));
}
```

```204:210:app/(store)/products/[slug]/page.tsx
export default function ProductPage({ params }: ProductPageProps) {
  return (
    <div className="py-12 sm:py-20">
      <Container>
        <Suspense fallback={<CatalogueLoading label="Loading this shawl." />}>
          <ProductDetail params={params} />
```

```31:36:app/(store)/products/[slug]/page.tsx
export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const result = await withCatalogue(() => getPublicProductRoute(slug));
  if (!result.ok || result.data.kind === "missing") {
    return { title: "Shawl" };
```

Only the products route exports `generateStaticParams` under `app/`. Collections/shop do not — and they complete.

`getPublicProductRoute` fans into cached `readProducts` + `variantChoicesFor` + `descriptionDocumentFor` + `sizedProductImages`. That path **succeeds** for on-demand slugs on the Worker, so the lookup itself is capable of resolving; the failure correlates with the **sample prerender path**, not a permanent Mongo miss for `nishat`.

Generic metadata title is the explicit `"Shawl"` branch when the metadata lookup returns missing/unavailable for that request shell — consistent with a prerendered/incomplete sample path, not with shop’s live list cache.

Known CF postponed-state pressure is already documented in `next.config.ts` (`maxPostponedStateSize: "25mb"` for workerd zlib). That is a contributing platform constraint, not a separate app bug.

---

## Answers to investigation items

1. **Suspense:** Page shell is sync; only `ProductDetail` is inside Suspense with fallback “Loading this shawl.”
2. **Lookup + tags:** `getPublicProductRoute` → `getProductBySlug` → `readProducts` (`"use cache"`, `cacheTag("catalogue")`, `cacheLife("minutes")`), plus nested cached helpers. Same tag as shop/collection.
3. **Throw / hang / never resolve:** HTTP 200 with no Worker 1101; body never leaves Suspense for sample slugs (~1–3 s, stable incomplete HTML). Not a thrown catalogue problem UI. Dynamic slugs resolve.
4. **`generateMetadata`:** Same `getPublicProductRoute` path; sample routes show generic `Shawl` title; dynamic routes show product name — metadata shares the failing sample shell behaviour.
5. **Dynamic param / cache key:** Param is `slug`. Mismatch is **which slugs were prerendered** (`sampleProductSlugs`) vs on-demand ISR upgrade paths — not a slug string bug in DB.
6. **Worker logs / timeouts:** Public responses show `x-opennext: 1`, `x-nextjs-postponed: 1`, no Error 1101 in HTML. Full `wrangler tail` not required for the correlation above; intermittent slow/incomplete dynamic slugs possible under load but sample set is consistently broken.
7. **Shop/collection comparison:** Both use the same `readProducts` / `PUBLIC_CATALOGUE_TAG` stack **without** product `generateStaticParams`; both complete and reflect tag invalidation.

---

## Minimal proposed fix (do not implement yet)

1. **Remove** `generateStaticParams` from `app/(store)/products/[slug]/page.tsx`  
   - Next.js guidance: removing the export opts the dynamic route out of ISR prerender-for-listed-params; requests still use `"use cache"` data (`migrating-to-cache-components.md`).  
   - Expected: sample slugs follow the same on-demand path that already works for `kalamkari-1-19` / `kani-1-18`.
2. **Do not** disable Cache Components/PPR, **do not** add `revalidatePath` for catalogue, **do not** change payment logic.
3. Keep repository `"use cache"` + `revalidateTag("catalogue", "max")` / `updateTag` as today.
4. **Preview redeploy required** to take effect (out of scope for this investigation).
5. Optional follow-up (only if remove-params regresses TTFB): prerender **zero or one** cold slug with a proven build-time DB, or fix OpenNext postponed resume — not needed for the minimal unblock.

---

## Proposed regression tests (after fix + preview deploy)

| Test | Assert |
| --- | --- |
| HTTP probe sample slugs (`nishat`, `dal-garden`, …) | status 200; title contains product name (not only `Shawl ·`); HTML includes Price |
| HTTP probe dynamic slug (`kalamkari-1-19`) | same completeness checks (no regression) |
| Metadata | `<title>` matches DB name for probed slug |
| Tag invalidate + `/shop` + `/collections/{category}` | name/price marker still appears (existing Stage C behaviour) |
| Tag invalidate + `/products/{slug}` | marker visible on a **working** detail page (use `name` field) |
| Optional local/staging | `getPublicProductRoute("nishat")` → `kind: "product"` when called outside Worker (data sanity) |

Scripts already drafted for diagnosis can be reused:  
`scripts/phase31-product-detail-diag.mjs`, `phase31-product-sample-vs-dynamic.mjs`, `phase31-product-headers.mjs`.

---

## Shop / collection caching confirmation

Unchanged and still functional on this Worker:

- Shop and collection listed Nishat and completed without Suspense hang during diagnosis.
- Prior Stage C tag probe: shop + collection reflected `name` markers (~attempt 2); staging product restored afterward.

---

## Recommended next action

Approve implementing the **remove `generateStaticParams`** change, then a **preview-only** deploy and the regression probes above. Do not treat product-detail cache SLA as green until sample slugs render Price + real titles.
