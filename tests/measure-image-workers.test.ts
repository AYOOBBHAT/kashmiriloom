import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldSkipCatalogueImageMeasure } from "@/lib/catalogue/worker-image-measure";

describe("catalogue image measure on Workers", () => {
  it("skips probing when OpenNext Cloudflare origin is set", () => {
    assert.equal(
      shouldSkipCatalogueImageMeasure({ OPEN_NEXT_ORIGIN: '{"default":"https://example.workers.dev"}' }),
      true,
    );
  });

  it("keeps probing in ordinary Node unless origin is set", () => {
    assert.equal(shouldSkipCatalogueImageMeasure({}), false);
  });

  it("allows an explicit Workers opt-in", () => {
    assert.equal(
      shouldSkipCatalogueImageMeasure({
        OPEN_NEXT_ORIGIN: '{"default":"https://example.workers.dev"}',
        ALLOW_WORKER_IMAGE_MEASURE: "1",
      }),
      false,
    );
  });
});
