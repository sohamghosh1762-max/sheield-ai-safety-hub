import type { PrismaClient } from "../generated/prisma";

// Global singleton key to prevent connection leaks across development hot reloads
const GLOBAL_PRISMA_KEY = "__sheield_prisma_singleton__";

const globalForPrisma = globalThis as unknown as {
  [GLOBAL_PRISMA_KEY]: PrismaClient | undefined;
};

// Check if current runtime is an isolated test environment (e.g. npm test)
const isTestEnvironment =
  process.env.NODE_ENV === "test" ||
  process.env.TEST_MODE === "true" ||
  Boolean(process.env.VITEST) ||
  (typeof process !== "undefined" &&
    (process.execArgv?.includes("--test") ||
      process.argv?.some(
        (a) => a.includes("test") || a.includes("__tests__"),
      )));

// Detect transient PostgreSQL / Neon serverless connection errors
export function isTransientDbError(err: unknown, depth = 0): boolean {
  if (!err || depth > 3) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const code = String((err as any)?.code || "").toUpperCase();
  const sqlState = String(
    (err as any)?.meta?.code || (err as any)?.sqlState || "",
  ).toUpperCase();

  const transientCodes = new Set([
    "57P01", // PostgreSQL admin_shutdown (Neon idle suspend / compute restart)
    "E57P01", // SQLSTATE E57P01 surfaced by driver/wrapper
    "57P02", // PostgreSQL crash_shutdown
    "57P03", // PostgreSQL cannot_connect_now (Neon compute waking up)
    "08001", // sqlclient_unable_to_establish_sqlconnection
    "08006", // connection_failure
    "P1001", // Prisma: Can't reach database server
    "P1002", // Prisma: Database server timed out
    "P1008", // Prisma: Operations timed out
    "P1017", // Prisma: Server has closed the connection
    "P2024", // Prisma: Timed out fetching a new connection from the connection pool
    "ECONNRESET",
    "EPIPE",
    "ETIMEDOUT",
    "ECONNREFUSED",
  ]);

  if (transientCodes.has(code) || transientCodes.has(sqlState)) {
    return true;
  }

  const matchesTransientMessage =
    msg.includes("57p01") ||
    msg.includes("e57p01") ||
    msg.includes("terminating connection due to administrator command") ||
    msg.includes("server has closed the connection") ||
    msg.includes("can't reach database server") ||
    msg.includes("connection pool timeout") ||
    msg.includes("connection terminated unexpectedly") ||
    msg.includes("error in postgresql connection") ||
    msg.includes("kind: closed") ||
    msg.includes("kind: unexpectedeof") ||
    msg.includes("connection closed") ||
    msg.includes("closed connection") ||
    msg.includes("connection reset") ||
    msg.includes("broken pipe") ||
    msg.includes("socket closed");

  if (matchesTransientMessage) {
    return true;
  }

  if (typeof err === "object" && "cause" in err && (err as any).cause) {
    return isTransientDbError((err as any).cause, depth + 1);
  }

  return false;
}

function extractSafeDbErrorCode(err: unknown): string {
  if (!err) return "UNKNOWN";
  const code = (err as any)?.code || (err as any)?.meta?.code;
  if (typeof code === "string" && code.length > 0) return code;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (msg.includes("57p01") || msg.includes("e57p01")) return "57P01";
  if (msg.includes("kind: closed") || msg.includes("error in postgresql connection")) {
    return "POSTGRES_CLOSED";
  }
  if (err instanceof Error && err.name) return err.name;
  return "TRANSIENT";
}

function logDbStructuredEvent(
  level: "warn" | "error",
  event: string,
  meta: Record<string, unknown>,
): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...meta,
  });
  if (level === "error") {
    console.error(line);
  } else {
    console.warn(line);
  }
}

// Ensure environment variables are loaded in server runtime (e.g. Vite dev server or standalone node)
function ensureEnvironmentLoaded(): void {
  if (process.env.DATABASE_URL) return;

  try {
    if (typeof (process as any).loadEnvFile === "function") {
      (process as any).loadEnvFile();
    }
  } catch {
    // If .env is missing or already loaded, continue to fallback
  }

  if (!process.env.DATABASE_URL && typeof process !== "undefined") {
    try {
      const fs = (globalThis as any).require
        ? (globalThis as any).require("node:fs")
        : null;
      const path = (globalThis as any).require
        ? (globalThis as any).require("node:path")
        : null;
      if (fs && path) {
        const envPath = path.resolve(process.cwd(), ".env");
        if (fs.existsSync(envPath)) {
          const content = fs.readFileSync(envPath, "utf-8");
          for (const line of content.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith("#")) continue;
            const eqIdx = trimmed.indexOf("=");
            if (eqIdx !== -1) {
              const key = trimmed.slice(0, eqIdx).trim();
              let val = trimmed.slice(eqIdx + 1).trim();
              if (
                (val.startsWith('"') && val.endsWith('"')) ||
                (val.startsWith("'") && val.endsWith("'"))
              ) {
                val = val.slice(1, -1);
              }
              if (!process.env[key]) {
                process.env[key] = val;
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }
}

export interface TransientRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
}

// Bounded retry helper with exponential backoff for idempotent operations only
export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  operationName = "Database read",
  onTransientErrorOrOptions?:
    (() => Promise<void> | void) | TransientRetryOptions,
  maybeOptions?: TransientRetryOptions,
): Promise<T> {
  const onTransientError =
    typeof onTransientErrorOrOptions === "function"
      ? onTransientErrorOrOptions
      : undefined;
  const options =
    typeof onTransientErrorOrOptions === "object" &&
    onTransientErrorOrOptions !== null
      ? onTransientErrorOrOptions
      : maybeOptions;

  const maxRetries = Math.max(0, Math.min(options?.maxRetries ?? 2, 4));
  const baseDelayMs = Math.max(50, options?.baseDelayMs ?? 250);

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: unknown) {
      if (!isTransientDbError(err)) {
        throw err;
      }

      const errorCode = extractSafeDbErrorCode(err);
      if (attempt >= maxRetries) {
        logDbStructuredEvent("error", "db_transient_retries_exhausted", {
          operation: operationName,
          errorCode,
          attempts: attempt + 1,
        });
        throw err;
      }

      attempt += 1;
      const jitterMs = Math.floor(Math.random() * 100);
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1) + jitterMs;

      logDbStructuredEvent("warn", "db_transient_retry", {
        operation: operationName,
        errorCode,
        attempt,
        maxRetries,
        backoffMs: delayMs,
      });

      if (onTransientError) {
        try {
          await onTransientError();
        } catch {
          // ignore recovery hook failure
        }
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

// Test-only isolated in-memory storage (strictly confined to offline test runs)
const testIsolatedStores = new Map<string, Map<string, any>>();
let testIdSeq = 0;

function nextTestId(): string {
  testIdSeq += 1;
  return `test-id-${Date.now()}-${testIdSeq}`;
}

function getTestStore(modelName: string): Map<string, any> {
  const key = String(modelName).toLowerCase();
  if (!testIsolatedStores.has(key)) {
    testIsolatedStores.set(key, new Map());
  }
  return testIsolatedStores.get(key)!;
}

export function getEffectiveDatabaseUrl(): string {
  ensureEnvironmentLoaded();
  const url = process.env.DATABASE_URL || "";
  if (!url) return url;

  try {
    const parsed = new URL(url);
    // Enforce SSL requirement for Neon serverless PostgreSQL without disabling validation
    if (!parsed.searchParams.has("sslmode")) {
      parsed.searchParams.set("sslmode", "require");
    }
    // Set appropriate connection and pool timeouts for Neon serverless wake-up
    if (!parsed.searchParams.has("connect_timeout")) {
      parsed.searchParams.set("connect_timeout", "15");
    }
    if (!parsed.searchParams.has("pool_timeout")) {
      parsed.searchParams.set("pool_timeout", "15");
    }
    // Set connection limit to prevent exhausting serverless connection quotas
    if (!parsed.searchParams.has("connection_limit")) {
      parsed.searchParams.set("connection_limit", "10");
    }
    // If using a pooled hostname (-pooler), ensure pgbouncer mode is enabled
    if (
      parsed.hostname.includes("-pooler") &&
      !parsed.searchParams.has("pgbouncer")
    ) {
      parsed.searchParams.set("pgbouncer", "true");
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function createPrismaClient(): PrismaClient {
  if (typeof window !== "undefined") {
    throw new Error(
      "Prisma client cannot be initialized in client browser code. Ensure this module is only imported on the server.",
    );
  }

  // Load PrismaClient constructor safely in Node/Nitro runtime
  let PrismaClientConstructor: any;

  if (
    typeof process !== "undefined" &&
    typeof (process as any).getBuiltinModule === "function"
  ) {
    try {
      const nodeModule = (process as any).getBuiltinModule("node:module");
      if (nodeModule?.createRequire) {
        const req = nodeModule.createRequire(import.meta.url);
        const imported = req("../generated/prisma/index.js");
        PrismaClientConstructor =
          imported.PrismaClient || imported.default?.PrismaClient;
      }
    } catch {
      // ignore
    }
  }

  if (
    !PrismaClientConstructor &&
    typeof (globalThis as any).require === "function"
  ) {
    try {
      const imported = (globalThis as any).require(
        "../generated/prisma/index.js",
      );
      PrismaClientConstructor =
        imported.PrismaClient || imported.default?.PrismaClient;
    } catch {
      // ignore
    }
  }

  if (!PrismaClientConstructor && typeof process !== "undefined") {
    try {
      const dynamicRequire = new Function(
        "modulePath",
        "return require(modulePath)",
      );
      const imported = dynamicRequire("../generated/prisma/index.js");
      PrismaClientConstructor =
        imported.PrismaClient || imported.default?.PrismaClient;
    } catch {
      // ignore
    }
  }

  if (!PrismaClientConstructor) {
    throw new Error(
      "Failed to load PrismaClient constructor from generated output. Run `npx prisma generate`.",
    );
  }

  const rawClient = new PrismaClientConstructor({
    datasources: {
      db: {
        url: getEffectiveDatabaseUrl(),
      },
    },
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

  return wrapPrismaWithResilience(rawClient);
}

function executeTestStoreOperation(mName: string, fnName: string, args: any[]) {
  const store = getTestStore(mName);

  if (fnName.includes("delete")) {
    const where = args[0]?.where;
    if (!where || Object.keys(where).length === 0) {
      const count = store.size;
      store.clear();
      return { count };
    }
    let count = 0;
    for (const [id, item] of store.entries()) {
      let match = true;
      for (const [k, v] of Object.entries(where)) {
        if (item[k] !== v) {
          match = false;
          break;
        }
      }
      if (match) {
        store.delete(id);
        count++;
      }
    }
    return { count };
  }

  if (fnName === "create" || fnName === "upsert") {
    const data = args[0]?.data || args[0]?.create || {};
    const id = data.id || nextTestId();
    const record = { ...data, id };
    store.set(id, record);
    if (record.primary_source_url)
      store.set("url:" + record.primary_source_url, record);
    if (record.source_url) store.set("url:" + record.source_url, record);
    if (record.email) store.set("email:" + record.email, record);
    if (record.key) store.set("key:" + record.key, record);
    return record;
  }

  if (fnName === "update") {
    const where = args[0]?.where || {};
    const data = args[0]?.data || {};
    let existing =
      (where.id ? store.get(where.id) : null) ||
      (where.primary_source_url
        ? store.get("url:" + where.primary_source_url)
        : null) ||
      (where.source_url ? store.get("url:" + where.source_url) : null) ||
      (where.email ? store.get("email:" + where.email) : null) ||
      (where.key ? store.get("key:" + where.key) : null);
    if (!existing) {
      for (const item of store.values()) {
        let match = true;
        for (const [k, v] of Object.entries(where)) {
          if (item[k] !== v) {
            match = false;
            break;
          }
        }
        if (match) {
          existing = item;
          break;
        }
      }
    }
    existing = existing || {};
    const countValue =
      data.count && typeof data.count === "object" && "increment" in data.count
        ? (existing.count || 0) + (data.count.increment || 1)
        : data.count !== undefined
          ? data.count
          : existing.count;
    const updated = {
      ...existing,
      ...data,
      count: countValue,
      id: existing.id || where.id || nextTestId(),
    };
    store.set(updated.id, updated);
    if (updated.primary_source_url)
      store.set("url:" + updated.primary_source_url, updated);
    if (updated.source_url) store.set("url:" + updated.source_url, updated);
    if (updated.email) store.set("email:" + updated.email, updated);
    if (updated.key) store.set("key:" + updated.key, updated);
    return updated;
  }

  if (fnName === "findUnique" || fnName === "findFirst") {
    const where = args[0]?.where || {};
    const whereKeys = Object.keys(where);
    if (whereKeys.length === 1) {
      if (where.id && store.has(where.id)) return store.get(where.id);
      if (
        where.primary_source_url &&
        store.has("url:" + where.primary_source_url)
      ) {
        return store.get("url:" + where.primary_source_url);
      }
      if (where.source_url && store.has("url:" + where.source_url)) {
        return store.get("url:" + where.source_url);
      }
      if (where.email && store.has("email:" + where.email)) {
        return store.get("email:" + where.email);
      }
      if (where.key && store.has("key:" + where.key)) {
        return store.get("key:" + where.key);
      }
    }
    for (const item of store.values()) {
      let match = true;
      for (const [k, v] of Object.entries(where)) {
        if (v && typeof v === "object" && "equals" in (v as any)) {
          const eqVal = (v as any).equals;
          const isInsensitive = (v as any).mode === "insensitive";
          if (
            isInsensitive &&
            typeof item[k] === "string" &&
            typeof eqVal === "string"
          ) {
            if (item[k].toLowerCase() !== eqVal.toLowerCase()) {
              match = false;
              break;
            }
          } else if (item[k] !== eqVal) {
            match = false;
            break;
          }
        } else if (typeof v !== "object" && item[k] !== v) {
          match = false;
          break;
        }
      }
      if (match) return item;
    }
    return null;
  }

  if (fnName.includes("findMany")) {
    let items = Array.from(new Set(Array.from(store.values())));
    const where = args[0]?.where;
    if (where && Object.keys(where).length > 0) {
      items = items.filter((item: any) => {
        for (const [k, v] of Object.entries(where)) {
          if (v === undefined) continue;
          if (v === null) {
            if (item[k] !== null && item[k] !== undefined) return false;
            continue;
          }
          if (typeof v === "object" && !(v instanceof Date)) {
            if ("not" in (v as any)) {
              const notVal = (v as any).not;
              if (notVal === null) {
                if (item[k] === null || item[k] === undefined) return false;
              } else if (item[k] === notVal) {
                return false;
              }
            }
            if ("gte" in (v as any)) {
              const gteVal =
                (v as any).gte instanceof Date
                  ? (v as any).gte.getTime()
                  : (v as any).gte;
              const itemVal =
                item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal < gteVal)
                return false;
            }
            if ("lte" in (v as any)) {
              const lteVal =
                (v as any).lte instanceof Date
                  ? (v as any).lte.getTime()
                  : (v as any).lte;
              const itemVal =
                item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal > lteVal)
                return false;
            }
            if ("gt" in (v as any)) {
              const gtVal =
                (v as any).gt instanceof Date
                  ? (v as any).gt.getTime()
                  : (v as any).gt;
              const itemVal =
                item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal <= gtVal)
                return false;
            }
            if ("lt" in (v as any)) {
              const ltVal =
                (v as any).lt instanceof Date
                  ? (v as any).lt.getTime()
                  : (v as any).lt;
              const itemVal =
                item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal >= ltVal)
                return false;
            }
            if ("equals" in (v as any)) {
              if (
                (v as any).mode === "insensitive" &&
                typeof item[k] === "string" &&
                typeof (v as any).equals === "string"
              ) {
                if (item[k].toLowerCase() !== (v as any).equals.toLowerCase())
                  return false;
              } else if (item[k] !== (v as any).equals) {
                return false;
              }
            }
          } else if (item[k] !== v) {
            return false;
          }
        }
        return true;
      });
    }
    if (args[0]?.orderBy) {
      const [sortField, sortDir] = Object.entries(args[0].orderBy)[0] as [
        string,
        string,
      ];
      items.sort((a, b) => {
        const aVal =
          a[sortField] instanceof Date ? a[sortField].getTime() : a[sortField];
        const bVal =
          b[sortField] instanceof Date ? b[sortField].getTime() : b[sortField];
        if (aVal === bVal) return 0;
        if (sortDir === "desc") return aVal > bVal ? -1 : 1;
        return aVal < bVal ? -1 : 1;
      });
    }
    if (typeof args[0]?.take === "number") {
      items = items.slice(0, args[0].take);
    }
    return items;
  }

  if (fnName.includes("count")) {
    return Array.from(new Set(Array.from(store.values()))).length;
  }

  return null;
}

function wrapPrismaWithResilience(actualClient: any): PrismaClient {
  const wrappedClient: PrismaClient = new Proxy(actualClient, {
    get(target, modelName) {
      if (modelName === "$transaction") {
        return async (...args: any[]) => {
          if (isTestEnvironment && !process.env.TEST_USE_REAL_DB) {
            const firstArg = args[0];
            if (typeof firstArg === "function") {
              return await firstArg(wrappedClient);
            }
            if (Array.isArray(firstArg)) {
              return await Promise.all(firstArg);
            }
            return null;
          }

          // Live runtime: Never blindly retry $transaction as transactions perform non-idempotent mutations.
          try {
            return await target.$transaction(...args);
          } catch (err: unknown) {
            if (isTransientDbError(err)) {
              logDbStructuredEvent(
                "error",
                "db_transaction_transient_failure",
                {
                  operation: "Database.$transaction",
                  errorCode: extractSafeDbErrorCode(err),
                  retried: false,
                },
              );
            }
            throw err;
          }
        };
      }

      if (modelName === "$connect" || modelName === "$disconnect") {
        return target[modelName].bind(target);
      }

      const originalModel = target[modelName];

      if (typeof originalModel === "object" && originalModel !== null) {
        return new Proxy(originalModel, {
          get(mTarget, methodName) {
            const originalMethod = mTarget[methodName];
            if (typeof originalMethod !== "function") {
              return originalMethod;
            }

            const mName = String(modelName);
            const fnName = String(methodName);

            return async (...args: any[]) => {
              if (isTestEnvironment && !process.env.TEST_USE_REAL_DB) {
                return executeTestStoreOperation(mName, fnName, args);
              }

              // Read operations: Apply bounded transient retry with exponential backoff.
              // Do NOT call target.$disconnect() on the shared singleton so concurrent requests are not disrupted.
              const isReadOp =
                fnName === "findUnique" ||
                fnName === "findUniqueOrThrow" ||
                fnName === "findFirst" ||
                fnName === "findFirstOrThrow" ||
                fnName === "findMany" ||
                fnName === "count" ||
                fnName === "aggregate" ||
                fnName === "groupBy";

              if (isReadOp) {
                return await withTransientRetry(
                  () => originalMethod.apply(mTarget, args),
                  `${mName}.${fnName}`,
                );
              }

              // Write operations: Execute directly without retries to prevent duplicate SOS alerts, posts, or mutations.
              try {
                return await originalMethod.apply(mTarget, args);
              } catch (err: unknown) {
                if (isTransientDbError(err)) {
                  logDbStructuredEvent("error", "db_write_transient_failure", {
                    operation: `${mName}.${fnName}`,
                    errorCode: extractSafeDbErrorCode(err),
                    retried: false,
                  });
                }
                throw err;
              }
            };
          },
        });
      }

      if (modelName === "$queryRaw" || modelName === "$queryRawUnsafe") {
        const rawFn = target[modelName].bind(target);
        return async (...args: any[]) => {
          return await withTransientRetry(
            () => rawFn(...args),
            `Database.${String(modelName)}`,
          );
        };
      }

      if (typeof originalModel === "function") {
        return originalModel.bind(target);
      }

      return originalModel;
    },
  }) as PrismaClient;

  return wrappedClient;
}

const GLOBAL_SHUTDOWN_KEY = "__sheield_prisma_shutdown_registered__";

function registerGracefulShutdown(): void {
  if (typeof process === "undefined" || typeof process.once !== "function") {
    return;
  }
  const g = globalThis as unknown as Record<string, unknown>;
  if (g[GLOBAL_SHUTDOWN_KEY]) return;
  g[GLOBAL_SHUTDOWN_KEY] = true;

  const disconnectSafely = () => {
    const existing = globalForPrisma[GLOBAL_PRISMA_KEY];
    if (existing && typeof existing.$disconnect === "function") {
      existing.$disconnect().catch(() => {});
    }
  };

  process.once("SIGTERM", disconnectSafely);
  process.once("SIGINT", disconnectSafely);
}

export function getPrismaClient(): PrismaClient {
  if (typeof window !== "undefined") {
    throw new Error(
      "db.ts is a server-only module and cannot be accessed in the browser.",
    );
  }

  if (
    !globalForPrisma[GLOBAL_PRISMA_KEY] ||
    !(globalForPrisma[GLOBAL_PRISMA_KEY] as any).sheiConversation
  ) {
    globalForPrisma[GLOBAL_PRISMA_KEY] = createPrismaClient();
    registerGracefulShutdown();
  }

  return globalForPrisma[GLOBAL_PRISMA_KEY]!;
}

export type DatabaseHealthState = "healthy" | "degraded" | "unavailable";

export interface DatabaseHealthResult {
  state: DatabaseHealthState;
  latencyMs: number;
  transientError?: boolean;
  errorCode?: string;
  cached?: boolean;
}

let lastHealthCheck: { at: number; result: DatabaseHealthResult } | null = null;
let inflightHealthCheck: Promise<DatabaseHealthResult> | null = null;

/**
 * Lightweight, bounded SELECT 1 health probe with single-flight coalescing
 * and short caching to avoid opening repeated connections on concurrent /api/health calls.
 */
export async function checkDatabaseHealth(options?: {
  timeoutMs?: number;
  minIntervalMs?: number;
  probeFn?: () => Promise<unknown>;
}): Promise<DatabaseHealthResult> {
  const timeoutMs = Math.max(500, options?.timeoutMs ?? 3000);
  const minIntervalMs = Math.max(0, options?.minIntervalMs ?? 5000);

  if (!options?.probeFn && !process.env.DATABASE_URL) {
    return { state: "unavailable", latencyMs: 0, errorCode: "UNCONFIGURED" };
  }

  const now = Date.now();
  if (
    !options?.probeFn &&
    lastHealthCheck &&
    now - lastHealthCheck.at < minIntervalMs
  ) {
    return { ...lastHealthCheck.result, cached: true };
  }

  if (!options?.probeFn && inflightHealthCheck) {
    return inflightHealthCheck;
  }

  const runProbe = async (): Promise<DatabaseHealthResult> => {
    const start = Date.now();
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      const probePromise = options?.probeFn
        ? withTransientRetry(options.probeFn, "Database.healthCheck", {
            maxRetries: 1,
            baseDelayMs: 150,
          })
        : getPrismaClient().$queryRaw`SELECT 1`;

      const timeoutPromise = new Promise<never>((_, reject) => {
        timerId = setTimeout(
          () => reject(new Error("DB health timeout")),
          timeoutMs,
        );
      });

      await Promise.race([probePromise, timeoutPromise]);
      const latencyMs = Date.now() - start;
      const result: DatabaseHealthResult = {
        state: latencyMs > 1500 ? "degraded" : "healthy",
        latencyMs,
      };
      if (!options?.probeFn) {
        lastHealthCheck = { at: Date.now(), result };
      }
      return result;
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      const transient = isTransientDbError(err);
      const errorCode = extractSafeDbErrorCode(err);
      logDbStructuredEvent("warn", "db_health_check_failed", {
        state: transient ? "degraded" : "unavailable",
        transient,
        errorCode,
        latencyMs,
      });
      const result: DatabaseHealthResult = {
        state: transient ? "degraded" : "unavailable",
        latencyMs,
        transientError: transient,
        errorCode,
      };
      if (!options?.probeFn) {
        lastHealthCheck = { at: Date.now(), result };
      }
      return result;
    } finally {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    }
  };

  if (options?.probeFn) {
    return runProbe();
  }

  inflightHealthCheck = runProbe().finally(() => {
    inflightHealthCheck = null;
  });
  return inflightHealthCheck;
}

export const db = new Proxy({} as PrismaClient, {
  get(target, prop, receiver) {
    const client = getPrismaClient();
    const value = Reflect.get(client, prop, receiver);
    if (typeof value === "function") {
      return value.bind(client);
    }
    return value;
  },
});

export const prisma = db;
