import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CUSTOMER_ARGON2ID, hashCustomerPassword, customerPasswordMatches } from "@/lib/customers/password";

describe("customer Argon2id parameters", () => {
  it("keeps the production strength parameters", () => {
    assert.equal(CUSTOMER_ARGON2ID.parallelism, 1);
    assert.equal(CUSTOMER_ARGON2ID.iterations, 2);
    assert.equal(CUSTOMER_ARGON2ID.memorySize, 19_456);
    assert.equal(CUSTOMER_ARGON2ID.hashLength, 32);
  });

  it("hashes and verifies with the encoded Argon2id prefix", async () => {
    const hash = await hashCustomerPassword("Aa1!param-regression-password");
    assert.match(hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.equal(await customerPasswordMatches("Aa1!param-regression-password", hash), true);
    assert.equal(await customerPasswordMatches("wrong-password-xx", hash), false);
  });
});
