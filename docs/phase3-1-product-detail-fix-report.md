# Phase 3.1 — Product Detail Suspense Fix Report

**Date:** 2026-11-12  
**Change:** Removed `generateStaticParams()` from `app/(store)/products/[slug]/page.tsx`  
**Preview Worker version:** `2ca585b1-20e9-414e-9c5c-bd5554338a25`  
**URL:** `https://kashmiriloom-preview.kashmiriloom.workers.dev`  
**Production / DNS:** Untouched

---

## Local checks

| Check | Result |
| --- | --- |
| ESLint on changed file | **PASS** |
| Full `pnpm lint` | OOM (pre-existing project-wide); scoped lint clean |
| `tsc --noEmit` | **PASS** |
| `pnpm build` | **PASS** — `/products/[slug]` remains PPR shell without per-sample static paths |
| Cache Components / PPR | Kept enabled |
| `revalidatePath` | Not added |

---

## Deploy

1. `pnpm cf:deploy` → version `6482cc58-955c-4c67-9160-b439e9c5b5e5`
2. Purged **1432** stale preview `incremental-cache/*` KV keys left from prior `generateStaticParams` prerenders (`wrangler kv bulk delete`, preview NS only)
3. Redeploy → version **`2ca585b1-20e9-414e-9c5c-bd5554338a25`** (KV seed 47 build assets)

---

## Product route verification

Staging note: four sample products were `active: false` / `archived`. They were temporarily activated for route checks, then restored.

| Route | Title | Price | Exits Suspense | Images | Metadata | Timeout |
| --- | --- | --- | --- | --- | --- | --- |
| `/products/nishat` | Nishat Kani Shawl · KashmiriLoom | PASS | PASS | PASS | PASS | none |
| `/products/dal-garden` | Dal Garden Sozni · KashmiriLoom | PASS | PASS | PASS | PASS | none |
| `/products/chinar` | Chinar Wrap · KashmiriLoom | PASS | PASS | PASS | PASS | none |
| `/products/zabarwan` | Zabarwan Paisley · KashmiriLoom | PASS | PASS | PASS | PASS | none |
| `/products/gulab` | Gulab Sozni Stole · KashmiriLoom | PASS | PASS | PASS | PASS | none |
| `/products/sheen` | Sheen Everyday Shawl · KashmiriLoom | PASS | PASS | PASS | PASS | none |
| `/products/kalamkari-1-19` | Black Kalamkari Shawl · … | PASS | PASS | — | PASS | none |
| `/products/kani-1-18` | Ivory off-white Kani shawl · … | PASS | PASS | — | PASS | none |

Evidence: `docs/phase3-1-probe-six-now.json`

---

## Shop / collection / tag cache

| Check | Result |
| --- | --- |
| `/shop` lists samples while activated | **PASS** |
| `/collections/kani` | **PASS** |
| Tag invalidate + name marker on `/shop` | **PASS** (attempt 2) |
| Tag invalidate + name marker on `/products/nishat` | **PASS** (attempt 2) |
| Tag invalidate + name marker on `/collections/kani` | **PASS** (attempt 2) |
| Staging product visibility restored | **PASS** (`nishat` active; others restored archived) |

Evidence: `docs/phase3-1-cache-and-restore.json`

---

## Residual note

After the first deploy, gulab/sheen still served poisoned prerender shells until preview **KV incremental cache was bulk-purged** and the Worker redeployed. New builds without `generateStaticParams` do not recreate those shells.
