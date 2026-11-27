import "server-only";

import { revalidateTag } from "next/cache";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue/public-tag";

/**
 * Expire public `"use cache"` catalogue entries.
 *
 * Uses stale-while-revalidate (`"max"`) instead of `updateTag`:
 * on Cloudflare Workers, `revalidatePath` ISR plus blocking tag fills hung the
 * isolate after admin saves (shop `"use cache"` / waitUntil cancellations).
 * Catalogue `cacheLife("minutes")` already allows brief staleness.
 */
export function expirePublicCatalogue(): void {
  revalidateTag(PUBLIC_CATALOGUE_TAG, "max");
}

/** Route Handlers / webhooks — same SWR tag expiry. */
export function revalidatePublicCatalogue(): void {
  revalidateTag(PUBLIC_CATALOGUE_TAG, "max");
}
