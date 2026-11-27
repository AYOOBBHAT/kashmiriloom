import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue/public-tag";

describe("header catalogue uses a lean cached index", () => {
  it("loads client index and nav categories instead of full product DTOs", () => {
    const header = readFileSync("components/header-catalogue.tsx", "utf8");
    assert.match(header, /listCatalogueClientIndex/);
    assert.match(header, /listNavCategories/);
    assert.doesNotMatch(header, /listActiveProducts/);
    assert.doesNotMatch(header, /listPublicCategories/);
  });

  it("keeps the shared catalogue cache tag on lean readers", () => {
    assert.equal(PUBLIC_CATALOGUE_TAG, "catalogue");
    const index = readFileSync("lib/catalogue/client-index.ts", "utf8");
    const categories = readFileSync("lib/categories/public.ts", "utf8");
    assert.match(index, /"use cache"/);
    assert.match(index, /cacheTag\(PUBLIC_CATALOGUE_TAG\)/);
    assert.doesNotMatch(index, /measureImages/);
    assert.match(categories, /async function readNavCategories/);
    assert.match(categories, /cacheTag\(PUBLIC_CATALOGUE_TAG\)/);
    assert.match(categories, /\.select\("slug name"\)/);
  });
});
