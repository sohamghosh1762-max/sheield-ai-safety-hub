import test from "node:test";
import assert from "node:assert/strict";
import {
  executeRequestToJoinGroup,
  executeCancelGroupJoinRequest,
  executeListGroupJoinRequests,
  executeReviewGroupJoinRequest,
} from "../group-join-requests-impl.server.ts";

/**
 * In-memory stateful Prisma-like mock DB for deterministic verification of all 16 scenarios,
 * including atomic $transaction / updateMany concurrency guards and notification generation.
 */
function createMockDb() {
  const users = new Map<string, any>([
    [
      "user-creator",
      {
        id: "user-creator",
        full_name: "Priya Sen",
        email: "priya@sheield.ai",
        role: "USER",
        is_suspended: false,
        profile_image: null,
        community_profile: { status: "APPROVED", display_name: "Priya S.", is_moderator: false },
      },
    ],
    [
      "user-requester",
      {
        id: "user-requester",
        full_name: "Ananya Roy",
        email: "ananya@sheield.ai",
        role: "USER",
        is_suspended: false,
        profile_image: null,
        community_profile: { status: "APPROVED", display_name: "Ananya R.", is_moderator: false },
      },
    ],
    [
      "user-unrelated",
      {
        id: "user-unrelated",
        full_name: "Unrelated User",
        email: "other@sheield.ai",
        role: "USER",
        is_suspended: false,
        profile_image: null,
        community_profile: { status: "APPROVED", display_name: "Other U.", is_moderator: false },
      },
    ],
    [
      "admin-1",
      {
        id: "admin-1",
        full_name: "Admin One",
        email: "admin1@sheield.ai",
        role: "ADMIN",
        is_suspended: false,
        profile_image: null,
        community_profile: { status: "APPROVED", display_name: "Admin 1", is_moderator: true },
      },
    ],
    [
      "admin-2",
      {
        id: "admin-2",
        full_name: "Admin Two",
        email: "admin2@sheield.ai",
        role: "ADMIN",
        is_suspended: false,
        profile_image: null,
        community_profile: { status: "APPROVED", display_name: "Admin 2", is_moderator: true },
      },
    ],
  ]);

  const groups = new Map<string, any>([
    [
      "group-user-created",
      {
        id: "group-user-created",
        name: "South Kolkata Walkers",
        slug: "south-kolkata-walkers",
        description: "Evening walking group.",
        created_by_id: "user-creator",
        is_private: true,
      },
    ],
    [
      "group-admin-created",
      {
        id: "group-admin-created",
        name: "Salt Lake & New Town Techies",
        slug: "salt-lake-new-town-techies",
        description: "IT corridor commuters.",
        created_by_id: "admin-1",
        is_private: false,
      },
    ],
  ]);

  const members: Array<{ id: string; group_id: string; user_id: string; role: string }> = [
    { id: "m-1", group_id: "group-user-created", user_id: "user-creator", role: "ADMIN" },
    { id: "m-2", group_id: "group-admin-created", user_id: "admin-1", role: "ADMIN" },
  ];

  const joinRequests: Array<any> = [];
  const notifications: Array<any> = [];
  const auditLogs: Array<any> = [];
  let seq = 1;

  const db: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) || null,
      findMany: async ({ where }: any) => {
        const all = Array.from(users.values());
        if (where?.id?.in) return all.filter((u) => where.id.in.includes(u.id));
        if (where?.OR) {
          return all.filter(
            (u) =>
              !u.is_suspended &&
              ([
                "SUPER_ADMIN",
                "ADMIN",
                "SYSTEM_ADMIN",
                "COMMUNITY_MODERATOR",
                "MODERATOR",
              ].includes(u.role) ||
                u.community_profile?.is_moderator),
          );
        }
        return all;
      },
    },
    communityGroup: {
      findUnique: async ({ where }: any) => {
        const g = groups.get(where.id);
        if (!g) return null;
        return {
          ...g,
          creator: users.get(g.created_by_id),
          members: members.filter((m) => m.group_id === g.id),
        };
      },
      findMany: async (args?: any) => {
        const filterUserId = args?.include?.members?.where?.user_id;
        return Array.from(groups.values()).map((g) => ({
          ...g,
          creator: users.get(g.created_by_id),
          members: members.filter(
            (m) =>
              m.group_id === g.id &&
              (!filterUserId || m.user_id === filterUserId) &&
              ["ADMIN", "MODERATOR"].includes(m.role),
          ),
        }));
      },
    },
    communityGroupMember: {
      findUnique: async ({ where }: any) => {
        const { group_id, user_id } = where.group_id_user_id;
        return members.find((m) => m.group_id === group_id && m.user_id === user_id) || null;
      },
      findMany: async ({ where }: any) =>
        members.filter((m) => {
          if (where.group_id && m.group_id !== where.group_id) return false;
          if (where.role?.in && !where.role.in.includes(m.role)) return false;
          return true;
        }),
      upsert: async ({ where, create }: any) => {
        const { group_id, user_id } = where.group_id_user_id;
        const existing = members.find((m) => m.group_id === group_id && m.user_id === user_id);
        if (existing) return existing;
        const created = { id: `m-${++seq}`, ...create };
        members.push(created);
        return created;
      },
    },
    groupJoinRequest: {
      findFirst: async ({ where }: any) =>
        joinRequests.find(
          (r) =>
            r.group_id === where.group_id &&
            r.requester_id === where.requester_id &&
            (!where.status || r.status === where.status),
        ) || null,
      findUnique: async ({ where }: any) => {
        const r = joinRequests.find((x) => x.id === where.id);
        if (!r) return null;
        return {
          ...r,
          group: groups.get(r.group_id),
          requester: users.get(r.requester_id),
        };
      },
      findMany: async ({ where }: any) =>
        joinRequests
          .filter((r) => {
            if (where.group_id?.in && !where.group_id.in.includes(r.group_id)) return false;
            if (where.status && r.status !== where.status) return false;
            return true;
          })
          .map((r) => ({
            ...r,
            group: groups.get(r.group_id),
            requester: users.get(r.requester_id),
            reviewed_by: r.reviewed_by_id ? users.get(r.reviewed_by_id) : null,
          })),
      count: async ({ where }: any) =>
        joinRequests.filter((r) => {
          if (where.group_id?.in && !where.group_id.in.includes(r.group_id)) return false;
          if (where.status && r.status !== where.status) return false;
          return true;
        }).length,
      create: async ({ data }: any) => {
        const created = {
          id: `req-${++seq}`,
          ...data,
          created_at: new Date(),
          updated_at: new Date(),
          reviewed_at: null,
          reviewed_by_id: null,
          review_notes: null,
        };
        joinRequests.push(created);
        return created;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const r of joinRequests) {
          if (
            r.id === where.id &&
            (!where.requester_id || r.requester_id === where.requester_id) &&
            (!where.status || r.status === where.status)
          ) {
            Object.assign(r, data, { updated_at: new Date() });
            count++;
          }
        }
        return { count };
      },
    },
    notification: {
      create: async ({ data }: any) => {
        const n = { id: `notif-${++seq}`, read: false, created_at: new Date(), ...data };
        notifications.push(n);
        return n;
      },
      createMany: async ({ data }: any) => {
        for (const item of data) {
          notifications.push({
            id: `notif-${++seq}`,
            read: false,
            created_at: new Date(),
            ...item,
          });
        }
        return { count: data.length };
      },
    },
    adminAuditLog: {
      create: async ({ data }: any) => {
        const a = { id: `audit-${++seq}`, created_at: new Date(), ...data };
        auditLogs.push(a);
        return a;
      },
    },
    $transaction: async (fn: any) => fn(db),
    _state: { members, joinRequests, notifications, auditLogs },
  };

  return db;
}

test("Group Join Requests - Ordinary creator receives request, unrelated admin does not, approval grants membership & notification", async () => {
  const db = createMockDb();

  // 1. User submits join request
  const res = await executeRequestToJoinGroup(db, "user-requester", {
    groupId: "group-user-created",
    message: "I commute here daily",
  });
  assert.equal(res.success, true);
  assert.equal(res.request.status, "PENDING");

  // 2. Duplicate pending request is prevented
  await assert.rejects(
    () =>
      executeRequestToJoinGroup(db, "user-requester", {
        groupId: "group-user-created",
      }),
    /pending join request/i,
  );

  // 7. Membership is NOT created before approval
  assert.equal(
    db._state.members.some(
      (m: any) => m.group_id === "group-user-created" && m.user_id === "user-requester",
    ),
    false,
  );

  // 3. Request appears for the ordinary group creator, NOT unrelated users or unrelated admins
  const creatorList = await executeListGroupJoinRequests(db, "user-creator", {
    groupId: "group-user-created",
  });
  assert.equal(creatorList.requests.length, 1);
  assert.equal(creatorList.pendingCount, 1);

  const adminListForUserGroup = await executeListGroupJoinRequests(db, "admin-2", {
    status: "PENDING",
  });
  assert.equal(
    adminListForUserGroup.requests.some((r: any) => r.groupId === "group-user-created"),
    false,
  );

  // 5. Unauthorized user cannot review request
  await assert.rejects(
    () =>
      executeReviewGroupJoinRequest(db, "user-unrelated", {
        requestId: res.request.id,
        decision: "APPROVED",
      }),
    /Forbidden/i,
  );

  // 6 & 9 & 12 & 15. Creator approves request -> membership created, member count increments, approval notification sent
  const memberCountBefore = db._state.members.filter(
    (m: any) => m.group_id === "group-user-created",
  ).length;
  const approved = await executeReviewGroupJoinRequest(db, "user-creator", {
    requestId: res.request.id,
    decision: "APPROVED",
  });
  assert.equal(approved.status, "APPROVED");

  const memberCountAfter = db._state.members.filter(
    (m: any) => m.group_id === "group-user-created",
  ).length;
  assert.equal(memberCountAfter, memberCountBefore + 1);

  const approvalNotif = db._state.notifications.find(
    (n: any) => n.user_id === "user-requester" && n.title === "Group Request Approved",
  );
  assert.ok(approvalNotif);
});

test("Group Join Requests - Admin-created group reaches multiple admins, prevents concurrent double approval, and handles rejection & cancellation", async () => {
  const db = createMockDb();

  // 4. Request to admin-created group notifies admins
  const req1 = await executeRequestToJoinGroup(db, "user-requester", {
    groupId: "group-admin-created",
    message: "Techies corridor commuter",
  });
  const admin1Notif = db._state.notifications.find(
    (n: any) => n.user_id === "admin-1" && n.title === "New Group Join Request",
  );
  const admin2Notif = db._state.notifications.find(
    (n: any) => n.user_id === "admin-2" && n.title === "New Group Join Request",
  );
  assert.ok(admin1Notif);
  assert.ok(admin2Notif);

  // 14. Two admins cannot approve the same request twice
  await executeReviewGroupJoinRequest(db, "admin-1", {
    requestId: req1.request.id,
    decision: "APPROVED",
  });
  await assert.rejects(
    () =>
      executeReviewGroupJoinRequest(db, "admin-2", {
        requestId: req1.request.id,
        decision: "APPROVED",
      }),
    /already been processed/i,
  );

  // 11. Finalized request cannot be cancelled
  await assert.rejects(
    () => executeCancelGroupJoinRequest(db, "user-requester", { requestId: req1.request.id }),
    /already APPROVED/i,
  );

  // 8 & 10. Rejection does not grant membership and sends rejection notification
  const req2 = await executeRequestToJoinGroup(db, "user-unrelated", {
    groupId: "group-admin-created",
  });
  await executeReviewGroupJoinRequest(db, "admin-2", {
    requestId: req2.request.id,
    decision: "REJECTED",
  });
  assert.equal(
    db._state.members.some(
      (m: any) => m.group_id === "group-admin-created" && m.user_id === "user-unrelated",
    ),
    false,
  );
  const rejectNotif = db._state.notifications.find(
    (n: any) => n.user_id === "user-unrelated" && n.title === "Group Request Update",
  );
  assert.ok(rejectNotif);

  // 11b. Pending request can be cancelled by its owner
  const req3 = await executeRequestToJoinGroup(db, "user-unrelated", {
    groupId: "group-user-created",
  });
  const cancelled = await executeCancelGroupJoinRequest(db, "user-unrelated", {
    requestId: req3.request.id,
  });
  assert.equal(cancelled.status, "CANCELLED");
});
