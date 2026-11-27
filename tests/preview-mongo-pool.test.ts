import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PREVIEW_MONGO_CONNECT_OPTIONS,
  connectionIsUsable,
  isRecoverableMongoError,
} from "@/lib/mongodb";

describe("preview Mongo connection pool (Workers + Atlas M0)", () => {
  it("keeps a small pool and bounded server selection", () => {
    assert.equal(PREVIEW_MONGO_CONNECT_OPTIONS.maxPoolSize, 2);
    assert.equal(PREVIEW_MONGO_CONNECT_OPTIONS.serverSelectionTimeoutMS, 5_000);
    assert.equal(PREVIEW_MONGO_CONNECT_OPTIONS.maxIdleTimeMS, 10_000);
    assert.equal(PREVIEW_MONGO_CONNECT_OPTIONS.bufferCommands, false);
  });

  it("treats closed-topology connection errors as recoverable", () => {
    assert.equal(isRecoverableMongoError(new Error("Connection closed")), true);
    assert.equal(isRecoverableMongoError(Object.assign(new Error("Client must be connected"), { name: "MongoNotConnectedError" })), true);
    assert.equal(isRecoverableMongoError(new Error("validation failed")), false);
  });

  it("rejects cached handles when the driver topology is missing", () => {
    const fake = {
      connection: {
        readyState: 1,
        getClient() {
          return { topology: undefined };
        },
      },
    };
    assert.equal(connectionIsUsable(fake as never), false);
  });
});
