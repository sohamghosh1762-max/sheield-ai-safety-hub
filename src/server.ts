if (typeof globalThis.exports === "undefined") {
  (globalThis as any).exports = {};
}
if (typeof globalThis.module === "undefined") {
  (globalThis as any).module = { exports: {} };
}

import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (
    request: Request,
    env: unknown,
    ctx: unknown,
  ) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  response: Response,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  const captured =
    consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`);
  console.error(captured);
  return new Response(renderErrorPage(captured), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as {
      unhandled?: unknown;
      message?: unknown;
    };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "DENY");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  if (!headers.has("Permissions-Policy")) {
    headers.set(
      "Permissions-Policy",
      "camera=(self), microphone=(self), geolocation=(self)",
    );
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    if (env && typeof env === "object") {
      for (const [key, value] of Object.entries(env)) {
        if (typeof value === "string") {
          process.env[key] = value;
        }
      }
    }

    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      const { createCorrelationId, logServerEvent } =
        await import("./lib/logger.server");
      const correlationId = createCorrelationId();
      try {
        const { getServerEnv, resolvePythonExecutable } =
          await import("./lib/env.server");
        const validated = getServerEnv();
        let dbHealthy = false;
        let dbError = false;
        if (validated.DATABASE_URL) {
          try {
            const { prisma } = await import("./lib/db");
            await Promise.race([
              prisma.$queryRaw`SELECT 1`,
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error("DB timeout")), 3000),
              ),
            ]);
            dbHealthy = true;
          } catch (healthErr) {
            dbError = true;
            const { isTransientDbError } = await import("./lib/db");
            logServerEvent(
              "warn",
              "health_check_db_unreachable",
              {
                transient: isTransientDbError(healthErr),
                errorName:
                  healthErr instanceof Error ? healthErr.name : "Error",
              },
              correlationId,
            );
          }
        }
        const fcmConfigured = Boolean(
          process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
          (process.env.FIREBASE_CLIENT_EMAIL &&
            process.env.FIREBASE_PRIVATE_KEY),
        );
        const statusCode = dbHealthy ? 200 : 503;
        return new Response(
          JSON.stringify({
            status: dbHealthy ? "ok" : "degraded",
            database: dbHealthy
              ? "connected"
              : dbError
                ? "unreachable"
                : "unconfigured",
            externalIntegrations: {
              pythonRuntimeConfigured: Boolean(resolvePythonExecutable()),
              fcmConfigured,
            },
            timestamp: new Date().toISOString(),
          }),
          {
            status: statusCode,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "x-correlation-id": correlationId,
            },
          },
        );
      } catch (err) {
        logServerEvent(
          "error",
          "health_check_failed",
          { error: err instanceof Error ? err.message : "unknown" },
          correlationId,
        );
        return new Response(
          JSON.stringify({
            status: "error",
            message: "Health check failed",
            timestamp: new Date().toISOString(),
          }),
          {
            status: 503,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "x-correlation-id": correlationId,
            },
          },
        );
      }
    }
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      return applySecurityHeaders(normalized);
    } catch (error) {
      if (error instanceof Response) {
        return error;
      }
      console.error(error);
      return new Response(renderErrorPage(error), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
