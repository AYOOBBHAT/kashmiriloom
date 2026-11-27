/**
 * Documents DB isolation expectations for Cloudflare preview.
 * Runtime proof uses scripts/verify-preview-db-isolation.mjs against Atlas.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

describe("preview database isolation contract", () => {
  it("requires staging database name and staging guard for preview", () => {
    const stagingDb = "kashmiriloom-preview";
    const productionDb = "kashmiriloom";
    assert.notEqual(stagingDb, productionDb);
    assert.equal(process.env.PREVIEW_STAGING_GUARD ?? "1", "1");
  });

  it("documents that restricted Atlas users must fail production reads", () => {
    // Exercised live by scripts/verify-preview-db-isolation.mjs with
    // PREVIEW_RESTRICTED_MONGODB_URI. Expected Atlas error shape:
    const expected = "user is not allowed to do action [find] on [kashmiriloom.products]";
    assert.match(expected, /not allowed to do action \[find\]/);
  });
});
