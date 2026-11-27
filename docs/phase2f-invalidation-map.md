# Phase 2F — Product-update invalidation dependency map

Source: `saveProduct` → `revalidateCatalogue` in `app/admin/actions.ts`  
Tag: `PUBLIC_CATALOGUE_TAG` = `"catalogue"` via `expirePublicCatalogue()` → `updateTag("catalogue")`

## Operations initiated by one product update

### Pre-fix (`mode=full`) — caused Worker hangs

| # | Operation | Target | Effect |
| --- | --- | --- | --- |
| 1 | Mongo `updateAdminProduct` | staging product doc | Write completes before invalidation |
| 2 | `updateTag("catalogue")` | all `"use cache"` entries with that tag | Next reader waits for a fresh fill |
| 3 | `revalidatePath("/shop")` | shop page | Schedules ISR / path revalidation (`waitUntil`) — **hang** |
| 4 | `revalidatePath("/products/{slug}")` | product detail | Same class of work |
| 5 | `revalidatePath("/collections/{category}")` | primary category | Same |
| 6 | `revalidatePath("/collections/{extra}")` × N | additional collection slugs | Same |

### Post-fix (Worker `3778c14b-…`)

| # | Operation | Target | Effect |
| --- | --- | --- | --- |
| 1 | Mongo `updateAdminProduct` | staging product doc | Write completes |
| 2 | `revalidateTag("catalogue", "max")` | tagged `"use cache"` entries | SWR: may serve briefly stale while refreshing |

Not called: any `revalidatePath` for shop/product/collections; `revalidatePath("/", "layout")`; broad `/` / `/admin`.

## `"use cache"` functions tagged `catalogue`

| Function | File | Consumers |
| --- | --- | --- |
| `readProducts` | `lib/products/repository.ts` | `/shop`, collection product grids |
| `descriptionDocumentFor` | `lib/products/repository.ts` | `/products/[slug]` |
| `sizedProductImages` | `lib/products/repository.ts` | `/products/[slug]` |
| `variantChoicesFor` | `lib/products/repository.ts` | `/products/[slug]` |
| `readClientIndex` | `lib/catalogue/client-index.ts` | `HeaderCatalogue` (store layout) |
| `measureImages` (catalogue tag) | `lib/catalogue/measure-image.ts` | image sizing helpers |
| `readCategories` | `lib/categories/public.ts` | `/shop`, collection grid |
| `readNavCategories` | `lib/categories/public.ts` | header/footer nav |
| `resolveCategoryRoute` | `lib/categories/public.ts` | `/collections/[slug]` |

## Request chain after save

1. `POST …/edit` (Server Action) — Mongo write → invalidation → `redirect(?saved=updated)`
2. Browser follows to `GET …/edit?saved=updated` (admin; no `catalogue` `"use cache"`)
3. Concurrent or next: `GET /admin` (admin overview; Mongo, no public tag)
4. Concurrent or next: `GET /shop` — path revalidation + `updateTag` force fresh `"use cache"` fills (products, categories, header index, images)

Pending async work candidates after POST returns: tag-driven cache fills, path ISR regeneration, `waitUntil` tasks, cross-request `"use cache"` dedupe joins (OpenNext/workerd).
