import test from "node:test";
import assert from "node:assert/strict";
import {
  isTransientDbError,
  withTransientRetry,
  getEffectiveDatabaseUrl,
  getPrismaClient,
  checkDatabaseHealth,
} from "../db.ts";

test("isTransientDbError detects Neon 57P01, E57P01, P1017, and socket errors", () => {
  assert.equal(
    isTransientDbError({ code: "57P01", message: "admin shutdown" }),
    true,
  );
  assert.equal(
    isTransientDbError({ code: "E57P01", message: "terminating connection" }),
    true,
  );
  assert.equal(
    isTransientDbError({
      code: "P1017",
      message: "Server has closed the connection.",
    }),
    true,
  );
  assert.equal(
    isTransientDbError({
      code: "P1001",
      message: "Can't reach database server",
    }),
    true,
  );
  assert.equal(
    isTransientDbError({ code: "P2024", message: "Connection pool timeout" }),
    true,
  );
  assert.equal(
    isTransientDbError({ code: "ECONNRESET", message: "read ECONNRESET" }),
    true,
  );
  assert.equal(
    isTransientDbError(
      new Error(
        "SQLSTATE E57P01 — FATAL: terminating connection due to administrator command",
      ),
    ),
    true,
  );

  // Non-transient business/constraint errors must NOT be classified as transient
  assert.equal(
    isTransientDbError({ code: "P2002", message: "Unique constraint failed" }),
    false,
  );
  assert.equal(
    isTransientDbError({ code: "P2025", message: "Record not found" }),
    false,
  );
  assert.equal(isTransientDbError(new Error("Invalid input")), false);
  assert.equal(isTransientDbError(null), false);
});

test("withTransientRetry retries idempotent operation with bounded backoff and recovers", async () => {
  let attempts = 0;
  const result = await withTransientRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        const err: any = new Error(
          "FATAL: terminating connection due to administrator command",
        );
        err.code = "57P01";
        throw err;
      }
      return "ok";
    },
    "test.read",
    { maxRetries: 2, baseDelayMs: 50 },
  );

  assert.equal(result, "ok");
  assert.equal(attempts, 3);
});

test("withTransientRetry stops after maxRetries and does not retry non-transient errors", async () => {
  let transientAttempts = 0;
  await assert.rejects(
    () =>
      withTransientRetry(
        async () => {
          transientAttempts += 1;
          const err: any = new Error(
            "FATAL: terminating connection due to administrator command",
          );
          err.code = "57P01";
          throw err;
        },
        "test.exhausted",
        { maxRetries: 2, baseDelayMs: 50 },
      ),
    /terminating connection/,
  );
  assert.equal(transientAttempts, 3);

  let constraintAttempts = 0;
  await assert.rejects(
    () =>
      withTransientRetry(
        async () => {
          constraintAttempts += 1;
          const err: any = new Error("Unique constraint violation");
          err.code = "P2002";
          throw err;
        },
        "test.nonTransient",
        { maxRetries: 2, baseDelayMs: 50 },
      ),
    /Unique constraint/,
  );
  assert.equal(constraintAttempts, 1);
});

test("getEffectiveDatabaseUrl configures pgbouncer and sslmode for Neon pooler URLs", () => {
  const originalUrl = process.env.DATABASE_URL;
  try {
    process.env.DATABASE_URL =
      "postgresql://user:pass@ep-example-pooler.us-east-1.aws.neon.tech/neondb";
    const effective = new URL(getEffectiveDatabaseUrl());
    assert.equal(effective.searchParams.get("sslmode"), "require");
    assert.equal(effective.searchParams.get("pgbouncer"), "true");
    assert.equal(effective.searchParams.get("connect_timeout"), "15");
    assert.equal(effective.searchParams.get("pool_timeout"), "15");
    assert.equal(effective.searchParams.get("connection_limit"), "10");
  } finally {
    process.env.DATABASE_URL = originalUrl;
  }
});

test("getPrismaClient returns a singleton instance across repeated calls", () => {
  const clientA = getPrismaClient();
  const clientB = getPrismaClient();
  assert.equal(clientA, clientB);
});

test("isTransientDbError detects Prisma PostgreSQL kind: Closed and wrapped cause errors", () => {
  assert.equal(
    isTransientDbError(
      new Error(
        "prisma:error Error in PostgreSQL connection: Error { kind: Closed, cause: None }",
      ),
    ),
    true,
  );
  assert.equal(
    isTransientDbError(
      new Error("Query failed", {
        cause: new Error("Error in PostgreSQL connection: Error { kind: Closed, cause: None }"),
      }),
    ),
    true,
  );
});

test("checkDatabaseHealth distinguishes healthy, degraded (transient), and unavailable states", async () => {
  const healthy = await checkDatabaseHealth({
    probeFn: async () => [{ "?column?": 1 }],
  });
  assert.equal(healthy.state, "healthy");

  let recoveryAttempts = 0;
  const recovered = await checkDatabaseHealth({
    probeFn: async () => {
      recoveryAttempts += 1;
      if (recoveryAttempts === 1) {
        throw new Error(
          "Error in PostgreSQL connection: Error { kind: Closed, cause: None }",
        );
      }
      return [{ "?column?": 1 }];
    },
  });
  assert.equal(recovered.state, "healthy");
  assert.equal(recoveryAttempts, 2);

  const degraded = await checkDatabaseHealth({
    probeFn: async () => {
      throw new Error(
        "Error in PostgreSQL connection: Error { kind: Closed, cause: None }",
      );
    },
  });
  assert.equal(degraded.state, "degraded");
  assert.equal(degraded.transientError, true);

  const unavailable = await checkDatabaseHealth({
    probeFn: async () => {
      const err: any = new Error("password authentication failed for user");
      err.code = "28P01";
      throw err;
    },
  });
  assert.equal(unavailable.state, "unavailable");
  assert.equal(unavailable.transientError, false);
});

test("Concurrent reads recover from transient kind: Closed while writes are never retried", async () => {
  // Concurrent reads recover independently
  const readResults = await Promise.all(
    [1, 2, 3, 4].map(async (id) => {
      let tries = 0;
      return withTransientRetry(
        async () => {
          tries += 1;
          if (tries === 1) {
            throw new Error(
              "Error in PostgreSQL connection: Error { kind: Closed, cause: None }",
            );
          }
          return { id, tries };
        },
        `concurrent.read.${id}`,
        { maxRetries: 2, baseDelayMs: 50 },
      );
    }),
  );
  assert.equal(readResults.length, 4);
  for (const r of readResults) {
    assert.equal(r.tries, 2);
  }

  // Simulated duplicate-write guard: non-idempotent SOS creation must execute once
  let writeCalls = 0;
  const executeSingleWrite = async () => {
    writeCalls += 1;
    throw new Error(
      "Error in PostgreSQL connection: Error { kind: Closed, cause: None }",
    );
  };
  await assert.rejects(
    () =>
      withTransientRetry(executeSingleWrite, "sosAlert.create", {
        maxRetries: 0,
      }),
    /kind: Closed/,
  );
  assert.equal(writeCalls, 1);
});
