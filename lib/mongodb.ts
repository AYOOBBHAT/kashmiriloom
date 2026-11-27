import "server-only";

import mongoose from "mongoose";
import {
  CatalogueAccessError,
  MISSING_URI_MESSAGE,
  UNAVAILABLE_MESSAGE,
  redactSecrets,
} from "@/lib/catalogue-error";
import { previewMongoMark } from "@/lib/mongodb-diag";

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  reconnect: Promise<typeof mongoose> | null;
};

const globalForMongoose = globalThis as typeof globalThis & {
  __kashmiriloomMongoose?: MongooseCache;
};

const cache: MongooseCache = globalForMongoose.__kashmiriloomMongoose ?? {
  conn: null,
  promise: null,
  reconnect: null,
};

globalForMongoose.__kashmiriloomMongoose = cache;
if (cache.reconnect === undefined) {
  cache.reconnect = null;
}

function uriNamesDatabase(uri: string): boolean {
  const withoutProtocol = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slash = withoutProtocol.indexOf("/");
  if (slash === -1) {
    return false;
  }
  const path = withoutProtocol.slice(slash + 1).split("?")[0] ?? "";
  return path.length > 0;
}

const PRODUCTION_DB_NAME = "kashmiriloom";
const STAGING_GUARD_FLAG = "PREVIEW_STAGING_GUARD";

/** Tuned for Atlas M0 + Cloudflare Workers; keep in sync with tests/preview-mongo-pool.test.ts */
export const PREVIEW_MONGO_CONNECT_OPTIONS = {
  bufferCommands: false,
  serverSelectionTimeoutMS: 5_000,
  maxPoolSize: 2,
  maxIdleTimeMS: 10_000,
} as const;

type WatchedConnection = mongoose.Connection & { __kashmiriloomWatching?: boolean };

/**
 * Mongoose can leave readyState=1 after the underlying MongoClient topology is gone
 * (forced close / dropped sockets). Returning that handle causes MongoNotConnectedError
 * / "Connection closed" on the next query. Check topology before reuse.
 */
export function connectionIsUsable(connected: typeof mongoose): boolean {
  if (connected.connection.readyState !== 1) {
    return false;
  }
  try {
    const client = connected.connection.getClient();
    if (!client) {
      return false;
    }
    const clientState = client as unknown as { closed?: boolean; topology?: unknown };
    if (typeof clientState.closed === "boolean" && clientState.closed) {
      return false;
    }
    return Boolean(clientState.topology);
  } catch {
    return false;
  }
}

function summarizeMongoError(error: unknown): { name: string; message: string; code?: string | number } {
  if (!(error instanceof Error)) {
    return { name: "Unknown", message: String(error).slice(0, 160) };
  }
  const code = (error as { code?: string | number }).code;
  return {
    name: error.name || "Error",
    message: redactSecrets(error.message).slice(0, 200),
    ...(code !== undefined ? { code } : {}),
  };
}

export function isRecoverableMongoError(error: unknown): boolean {
  const summary = summarizeMongoError(error);
  const haystack = `${summary.name} ${summary.message}`.toLowerCase();
  return (
    haystack.includes("connection closed") ||
    haystack.includes("not connected") ||
    haystack.includes("topology is closed") ||
    haystack.includes("server selection timed out") ||
    haystack.includes("mongonotconnectederror") ||
    haystack.includes("mongonetworkerror") ||
    summary.name === "MongoNotConnectedError" ||
    summary.name === "MongoNetworkError" ||
    summary.name === "MongoServerSelectionError"
  );
}

function namedDatabaseFromUri(uri: string): string | null {
  const withoutProtocol = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slash = withoutProtocol.indexOf("/");
  if (slash === -1) {
    return null;
  }
  const path = withoutProtocol.slice(slash + 1).split("?")[0] ?? "";
  return path.length > 0 ? path : null;
}

function assertStagingGuard(uri: string, connectedName: string | undefined): void {
  if (process.env[STAGING_GUARD_FLAG]?.trim() !== "1") {
    return;
  }
  const fromUri = namedDatabaseFromUri(uri);
  const resolved = connectedName || fromUri || "";
  if (!resolved || resolved === PRODUCTION_DB_NAME) {
    throw new CatalogueAccessError(
      "unavailable",
      "Preview staging guard blocked a connection to the production catalogue database. Point MONGODB_URI at the staging database name and keep PREVIEW_STAGING_GUARD=1.",
    );
  }
}

function invalidateCachedConnection(reason: string, connected?: typeof mongoose): void {
  previewMongoMark("invalidate", {
    reason,
    readyState: connected?.connection.readyState ?? cache.conn?.connection.readyState ?? -1,
  });
  if (!connected || cache.conn === connected) {
    cache.conn = null;
    cache.promise = null;
  }
}

function watchConnection(connected: typeof mongoose): void {
  const conn = connected.connection as WatchedConnection;
  if (conn.__kashmiriloomWatching) {
    return;
  }
  conn.__kashmiriloomWatching = true;
  conn.on("disconnected", () => invalidateCachedConnection("disconnected", connected));
  conn.on("close", () => invalidateCachedConnection("close", connected));
  conn.on("error", (error: unknown) => {
    const summary = summarizeMongoError(error);
    console.error(`Catalogue database connection error: ${summary.name}: ${summary.message}`);
    invalidateCachedConnection("error", connected);
  });
}

async function openConnection(uri: string): Promise<typeof mongoose> {
  const started = Date.now();
  previewMongoMark("connect-start", { readyState: mongoose.connection.readyState });
  const connected = await mongoose.connect(uri, {
    ...PREVIEW_MONGO_CONNECT_OPTIONS,
    ...(uriNamesDatabase(uri) ? {} : { dbName: "kashmiriloom" }),
  });
  assertStagingGuard(uri, connected.connection.name);
  watchConnection(connected);
  cache.conn = connected;
  previewMongoMark("connect-ok", {
    ms: Date.now() - started,
    readyState: connected.connection.readyState,
    usable: connectionIsUsable(connected),
  });
  return connected;
}

export async function connectToDatabase(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new CatalogueAccessError("missing-uri", MISSING_URI_MESSAGE);
  }
  if (!uri.startsWith("mongodb://") && !uri.startsWith("mongodb+srv://")) {
    throw new CatalogueAccessError(
      "missing-uri",
      "MONGODB_URI must be a mongodb:// or mongodb+srv:// connection string. See .env.example. The value is not shown here.",
    );
  }
  assertStagingGuard(uri, namedDatabaseFromUri(uri) ?? undefined);

  if (cache.conn && connectionIsUsable(cache.conn)) {
    assertStagingGuard(uri, cache.conn.connection.name);
    previewMongoMark("reuse", { readyState: cache.conn.connection.readyState });
    return cache.conn;
  }

  if (cache.conn && !connectionIsUsable(cache.conn)) {
    previewMongoMark("stale-reset", { readyState: cache.conn.connection.readyState });
    const stale = cache.conn;
    cache.conn = null;
    cache.promise = null;
    try {
      await stale.disconnect();
    } catch {
      // Ignore disconnect errors on already-dead clients.
    }
  }

  if (!cache.promise) {
    cache.promise = openConnection(uri).catch((error: unknown) => {
      cache.promise = null;
      cache.conn = null;
      if (error instanceof CatalogueAccessError) {
        throw error;
      }
      const summary = summarizeMongoError(error);
      previewMongoMark("connect-error", {
        errorName: summary.name,
        errorMessage: summary.message,
        ...(summary.code !== undefined ? { errorCode: summary.code } : {}),
      });
      console.error(`Catalogue database error: ${summary.name}: ${summary.message}`);
      throw new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE);
    });
  }

  const pending = cache.promise;
  try {
    // Joiners need a budget too — a canceled Worker request can leave cache.promise unresolved.
    return await Promise.race([pending, reconnectTimeout()]);
  } catch (error) {
    if (cache.promise === pending) {
      cache.promise = null;
      cache.conn = null;
    }
    throw error;
  }
}

const RECONNECT_BUDGET_MS = 8_000;

function reconnectTimeout(): Promise<typeof mongoose> {
  return new Promise((_, reject) => {
    setTimeout(() => {
      reject(new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE));
    }, RECONNECT_BUDGET_MS);
  });
}

async function reconnectAfterFailure(uri: string): Promise<typeof mongoose> {
  const existing = cache.reconnect;
  if (existing) {
    try {
      // Joiners also need a budget: a canceled Worker request can leave the shared
      // reconnect promise unresolved across request contexts.
      return await Promise.race([existing, reconnectTimeout()]);
    } catch {
      if (cache.reconnect === existing) {
        cache.reconnect = null;
      }
    }
  }
  if (cache.reconnect) {
    return Promise.race([cache.reconnect, reconnectTimeout()]);
  }
  cache.reconnect = (async () => {
    previewMongoMark("reconnect-start", { readyState: mongoose.connection.readyState });
    cache.conn = null;
    cache.promise = null;
    try {
      // Single shared reconnect — avoid overlapping disconnects under concurrent requests.
      try {
        await mongoose.disconnect();
      } catch {
        // ignore
      }
      return await openConnection(uri);
    } finally {
      cache.reconnect = null;
    }
  })();
  return Promise.race([cache.reconnect, reconnectTimeout()]);
}

/**
 * Run a DB-backed operation; on recoverable topology errors, reconnect once (mutex) and retry.
 * Does not log query payloads or credentials.
 */
export async function withDatabaseRetry<T>(operation: () => Promise<T>): Promise<T> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new CatalogueAccessError("missing-uri", MISSING_URI_MESSAGE);
  }
  await connectToDatabase();
  const started = Date.now();
  try {
    const value = await operation();
    previewMongoMark("op-ok", { ms: Date.now() - started });
    return value;
  } catch (error) {
    if (!isRecoverableMongoError(error)) {
      throw error;
    }
    const summary = summarizeMongoError(error);
    previewMongoMark("op-recover", {
      ms: Date.now() - started,
      errorName: summary.name,
      errorMessage: summary.message,
    });
    invalidateCachedConnection("op-recover");
    try {
      await reconnectAfterFailure(uri);
    } catch (reconnectError) {
      if (reconnectError instanceof CatalogueAccessError) {
        throw reconnectError;
      }
      const reconnectSummary = summarizeMongoError(reconnectError);
      previewMongoMark("reconnect-error", {
        errorName: reconnectSummary.name,
        errorMessage: reconnectSummary.message,
      });
      throw new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE);
    }
    const retryStarted = Date.now();
    try {
      const value = await operation();
      previewMongoMark("op-retry-ok", { ms: Date.now() - retryStarted });
      return value;
    } catch (retryError) {
      const retrySummary = summarizeMongoError(retryError);
      previewMongoMark("op-retry-error", {
        ms: Date.now() - retryStarted,
        errorName: retrySummary.name,
        errorMessage: retrySummary.message,
      });
      throw retryError;
    }
  }
}

export async function disconnectDatabase(): Promise<void> {
  cache.promise = null;
  const connected = cache.conn;
  cache.conn = null;
  if (!connected) {
    return;
  }
  await connected.disconnect();
}
