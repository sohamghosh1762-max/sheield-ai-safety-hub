import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { verifyAdminJWT, verifyJWT, ADMIN_COOKIE_NAME, COOKIE_NAME } from "./auth.server.ts";

async function getAuthenticatedCallerId(): Promise<string> {
  const adminToken = getCookie(ADMIN_COOKIE_NAME);
  if (adminToken) {
    const adminPayload = await verifyAdminJWT(adminToken);
    if (adminPayload?.userId) return adminPayload.userId;
  }

  const userToken = getCookie(COOKIE_NAME);
  if (userToken) {
    const userPayload = await verifyJWT(userToken);
    if (userPayload?.userId) return userPayload.userId;
  }

  throw new Error("Unauthorized: Please sign in to continue.");
}

export const requestToJoinGroup = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        groupId: z.string().uuid("Invalid group ID"),
        message: z.string().max(400).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db.ts");
    const userId = await getAuthenticatedCallerId();
    const { executeRequestToJoinGroup } = await import("./group-join-requests-impl.server.ts");
    return executeRequestToJoinGroup(db, userId, data);
  });

export const cancelGroupJoinRequest = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        requestId: z.string().uuid("Invalid request ID"),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db.ts");
    const userId = await getAuthenticatedCallerId();
    const { executeCancelGroupJoinRequest } = await import("./group-join-requests-impl.server.ts");
    return executeCancelGroupJoinRequest(db, userId, data);
  });

export const listGroupJoinRequests = createServerFn({ method: "POST" })
  .validator((data?: unknown) => {
    const payload =
      data && typeof data === "object" && "data" in data ? (data as any).data : data || {};
    return z
      .object({
        groupId: z.string().uuid().optional(),
        status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED", "ALL"]).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db.ts");
    const userId = await getAuthenticatedCallerId();
    const { executeListGroupJoinRequests } = await import("./group-join-requests-impl.server.ts");
    return executeListGroupJoinRequests(db, userId, data);
  });

export const reviewGroupJoinRequest = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    return z
      .object({
        requestId: z.string().uuid("Invalid request ID"),
        decision: z.enum(["APPROVED", "REJECTED"]),
        notes: z.string().max(400).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db.ts");
    const userId = await getAuthenticatedCallerId();
    const { executeReviewGroupJoinRequest } = await import("./group-join-requests-impl.server.ts");
    return executeReviewGroupJoinRequest(db, userId, data);
  });
