import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

/**
 * Regression: payment/webhook must not call revalidatePath (Cloudflare hang).
 * Settlement must not depend on cache invalidation succeeding.
 */
describe("payment and webhook cache invalidation", () => {
  test("confirmCheckout does not revalidate paths or catalogue after settle", () => {
    const source = readFileSync("app/(store)/checkout/payment-actions.ts", "utf8");
    assert.doesNotMatch(source, /revalidatePath\(/);
    assert.doesNotMatch(source, /expirePublicCatalogue\(/);
    assert.doesNotMatch(source, /revalidatePublicCatalogue\(/);
    assert.doesNotMatch(source, /revalidateTag\(/);
    assert.match(source, /return confirmTestPayment\(/);
  });

  test("webhook handler only returns status after receiveWebhook", () => {
    const source = readFileSync("app/api/razorpay/webhook/route.ts", "utf8");
    assert.match(source, /receiveWebhook\(/);
    assert.doesNotMatch(source, /revalidatePath\(/);
    assert.doesNotMatch(source, /revalidatePublicCatalogue\(/);
    assert.doesNotMatch(source, /expirePublicCatalogue\(/);
    assert.doesNotMatch(source, /revalidateTag\(/);
  });

  test("placeOrder uses catalogue tag only after stock reservation", () => {
    const source = readFileSync("app/(store)/checkout/actions.ts", "utf8");
    assert.match(source, /expirePublicCatalogue\(\)/);
    assert.doesNotMatch(source, /revalidatePath\(/);
  });

  test("fulfilment save uses catalogue tag only", () => {
    const source = readFileSync("app/admin/order-actions.ts", "utf8");
    assert.match(source, /expirePublicCatalogue\(\)/);
    assert.doesNotMatch(source, /revalidatePath\(/);
  });

  test("releaseHold expires catalogue tag only after successful stock restore", () => {
    const service = readFileSync("lib/payments/service.ts", "utf8");
    assert.match(service, /expireCatalogueAfterStockRestore/);
    assert.match(service, /if \(restoredStock\)/);
    assert.match(service, /import\("@\/lib\/catalogue\/public-cache"\)/);
    assert.match(service, /expirePublicCatalogue\(\)/);
    assert.doesNotMatch(service, /revalidatePath\(/);
    assert.doesNotMatch(service, /from "next\/cache"/);
    assert.doesNotMatch(service, /from "@\/lib\/catalogue\/public-cache"/);
  });

  test("admin catalogue actions stay tag-only without path invalidation", () => {
    const products = readFileSync("app/admin/actions.ts", "utf8");
    const categories = readFileSync("app/admin/category-actions.ts", "utf8");
    assert.match(products, /expirePublicCatalogue\(\)/);
    assert.match(categories, /expirePublicCatalogue\(\)/);
    assert.doesNotMatch(products, /revalidatePath\(/);
    assert.doesNotMatch(categories, /revalidatePath\(/);
  });
});
