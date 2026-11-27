import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";
import doQueue from "@opennextjs/cloudflare/overrides/queue/do-queue";
import d1NextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/d1-next-tag-cache";

/**
 * Preview Worker cache stack for Kashmiriloom.
 *
 * Incremental cache: Workers KV for this preview only.
 * R2 is the intended production backend, but this Cloudflare account has not
 * enabled the R2 subscription yet (API error 10042). Switch back to R2 once
 * the dashboard subscription is active.
 *
 * Cache interception stays off: PPR / Cache Components resume must stream.
 * Cache purge is omitted until a custom zone is attached (workers.dev cannot purge by zone).
 */
export default defineCloudflareConfig({
  incrementalCache: kvIncrementalCache,
  queue: doQueue,
  tagCache: d1NextTagCache,
  enableCacheInterception: false,
});
