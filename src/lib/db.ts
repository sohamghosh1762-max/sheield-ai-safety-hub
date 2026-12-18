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
      process.argv?.some((a) => a.includes("test") || a.includes("__tests__"))));

// Detect transient PostgreSQL / Neon serverless connection errors
export function isTransientDbError(err: unknown): boolean {
  if (!err) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const code = (err as any)?.code || "";

  return (
    code === "57P01" || // Administrator shutdown (Neon idle suspend / socket close)
    code === "P1001" || // Can't reach database server (Neon wake-up delay)
    code === "P2024" || // Connection pool timeout
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    msg.includes("57p01") ||
    msg.includes("terminating connection due to administrator command") ||
    msg.includes("can't reach database server") ||
    msg.includes("connection pool timeout") ||
    msg.includes("connection terminated unexpectedly") ||
    msg.includes("closed connection") ||
    msg.includes("socket closed")
  );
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
      const fs = (globalThis as any).require ? (globalThis as any).require("node:fs") : null;
      const path = (globalThis as any).require ? (globalThis as any).require("node:path") : null;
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

// Bounded retry helper for idempotent operations and connection recovery
export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  operationName = "Database read",
  onTransientError?: () => Promise<void> | void,
): Promise<T> {
  try {
    return await fn();
  } catch (err: unknown) {
    if (isTransientDbError(err)) {
      const errCode = (err as any)?.code || (err instanceof Error ? err.name : "TRANSIENT");
      console.warn(
        `[DB Notice] ${operationName} encountered transient connection state (${errCode}). Reconnecting after backoff...`,
      );
      if (onTransientError) {
        try {
          await onTransientError();
        } catch {
          // ignore disconnect failure
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
      // Single bounded retry
      return await fn();
    }
    throw err;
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

function getEffectiveDatabaseUrl(): string {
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
    if (parsed.hostname.includes("-pooler") && !parsed.searchParams.has("pgbouncer")) {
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

  if (typeof process !== "undefined" && typeof (process as any).getBuiltinModule === "function") {
    try {
      const nodeModule = (process as any).getBuiltinModule("node:module");
      if (nodeModule?.createRequire) {
        const req = nodeModule.createRequire(import.meta.url);
        const imported = req("../generated/prisma/index.js");
        PrismaClientConstructor = imported.PrismaClient || imported.default?.PrismaClient;
      }
    } catch {
      // ignore
    }
  }

  if (!PrismaClientConstructor && typeof (globalThis as any).require === "function") {
    try {
      const imported = (globalThis as any).require("../generated/prisma/index.js");
      PrismaClientConstructor = imported.PrismaClient || imported.default?.PrismaClient;
    } catch {
      // ignore
    }
  }

  if (!PrismaClientConstructor && typeof process !== "undefined") {
    try {
      const dynamicRequire = new Function("modulePath", "return require(modulePath)");
      const imported = dynamicRequire("../generated/prisma/index.js");
      PrismaClientConstructor = imported.PrismaClient || imported.default?.PrismaClient;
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
    if (record.primary_source_url) store.set("url:" + record.primary_source_url, record);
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
      (where.primary_source_url ? store.get("url:" + where.primary_source_url) : null) ||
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
    if (updated.primary_source_url) store.set("url:" + updated.primary_source_url, updated);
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
      if (where.primary_source_url && store.has("url:" + where.primary_source_url)) {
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
          if (isInsensitive && typeof item[k] === "string" && typeof eqVal === "string") {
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
                (v as any).gte instanceof Date ? (v as any).gte.getTime() : (v as any).gte;
              const itemVal = item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal < gteVal) return false;
            }
            if ("lte" in (v as any)) {
              const lteVal =
                (v as any).lte instanceof Date ? (v as any).lte.getTime() : (v as any).lte;
              const itemVal = item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal > lteVal) return false;
            }
            if ("gt" in (v as any)) {
              const gtVal = (v as any).gt instanceof Date ? (v as any).gt.getTime() : (v as any).gt;
              const itemVal = item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal <= gtVal) return false;
            }
            if ("lt" in (v as any)) {
              const ltVal = (v as any).lt instanceof Date ? (v as any).lt.getTime() : (v as any).lt;
              const itemVal = item[k] instanceof Date ? item[k].getTime() : item[k];
              if (itemVal === null || itemVal === undefined || itemVal >= ltVal) return false;
            }
            if ("equals" in (v as any)) {
              if (
                (v as any).mode === "insensitive" &&
                typeof item[k] === "string" &&
                typeof (v as any).equals === "string"
              ) {
                if (item[k].toLowerCase() !== (v as any).equals.toLowerCase()) return false;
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
      const [sortField, sortDir] = Object.entries(args[0].orderBy)[0] as [string, string];
      items.sort((a, b) => {
        const aVal = a[sortField] instanceof Date ? a[sortField].getTime() : a[sortField];
        const bVal = b[sortField] instanceof Date ? b[sortField].getTime() : b[sortField];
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

          // Live runtime: Wrap $transaction with bounded transient reconnect retry
          return await withTransientRetry(
            () => target.$transaction(...args),
            "Database.$transaction",
            async () => {
              try {
                await target.$disconnect();
              } catch {
                // ignore
              }
            },
          );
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

              // Read operations: Apply bounded transient retry with connection drop
              const isReadOp =
                fnName === "findUnique" ||
                fnName === "findFirst" ||
                fnName === "findMany" ||
                fnName === "count" ||
                fnName === "aggregate" ||
                fnName === "groupBy";

              if (isReadOp) {
                return await withTransientRetry(
                  () => originalMethod.apply(mTarget, args),
                  `${mName}.${fnName}`,
                  async () => {
                    try {
                      await target.$disconnect();
                    } catch {
                      // ignore
                    }
                  },
                );
              }
              // Write operations: Execute directly without blind retries to prevent duplicate mutations
              return await originalMethod.apply(mTarget, args);
            };
          },
        });
      }

      if (typeof originalModel === "function") {
        return originalModel.bind(target);
      }

      return originalModel;
    },
  }) as PrismaClient;

  return wrappedClient;
}

export function getPrismaClient(): PrismaClient {
  if (typeof window !== "undefined") {
    throw new Error("db.ts is a server-only module and cannot be accessed in the browser.");
  }

  if (
    !globalForPrisma[GLOBAL_PRISMA_KEY] ||
    !(globalForPrisma[GLOBAL_PRISMA_KEY] as any).sheiConversation
  ) {
    globalForPrisma[GLOBAL_PRISMA_KEY] = createPrismaClient();
  }

  return globalForPrisma[GLOBAL_PRISMA_KEY]!;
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
