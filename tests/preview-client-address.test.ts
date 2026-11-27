import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientAddress } from "@/lib/auth/rate-limit";

describe("preview Worker client address", () => {
  it("ignores client forwarding headers without a trusted platform", () => {
    assert.equal(clientAddress(new Headers({ "x-forwarded-for": "203.0.113.8" }), {}), "unknown");
    assert.equal(clientAddress(new Headers({ "cf-connecting-ip": "203.0.113.9" }), {}), "unknown");
  });

  it("trusts CF-Connecting-IP when OpenNext Cloudflare origin is present", () => {
    assert.equal(
      clientAddress(new Headers({ "cf-connecting-ip": "198.51.100.20" }), {
        OPEN_NEXT_ORIGIN: '{"default":{"host":"example.workers.dev"}}',
      }),
      "198.51.100.20",
    );
  });

  it("still prefers Vercel platform headers on Vercel", () => {
    assert.equal(
      clientAddress(
        new Headers({
          "x-vercel-forwarded-for": "198.51.100.50",
          "cf-connecting-ip": "203.0.113.8",
        }),
        { VERCEL: "1" },
      ),
      "198.51.100.50",
    );
  });
});
