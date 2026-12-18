import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { verifyJWT } from "./auth.server.ts";
import { getAuthorizedMediaSignedUrl } from "./community-media.server.ts";
import { enforceSharedRateLimit } from "./rate-limit.server.ts";
import { z } from "zod";

const COOKIE_NAME = "sheield_session";

async function checkRateLimit(userId: string, limit = 10, windowMs = 60000, keyPrefix = "community"): Promise<boolean> {
  try {
    await enforceSharedRateLimit(userId, { maxRequests: limit, windowMs, keyPrefix });
    return true;
  } catch {
    return false;
  }
}

// 1. Get current authenticated user ID
async function getAuthUserId(): Promise<string> {
  const token = getCookie(COOKIE_NAME);
  if (!token) {
    throw new Error("Unauthorized: Please log in to continue.");
  }
  const payload = await verifyJWT(token);
  if (!payload || !payload.userId) {
    throw new Error("Unauthorized: Invalid session token.");
  }
  return payload.userId;
}

// 2. Fetch authenticated user with community profile
async function getAuthUserWithCommunity(db: any, userId: string) {
  if (!userId || userId === "demo-admin-id") {
    throw new Error("Unauthorized: Invalid session.");
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      full_name: true,
      role: true,
      is_suspended: true,
      address_city: true,
      profile_image: true,
      community_profile: true,
    },
  });

  if (!user) {
    throw new Error("User account not found.");
  }
  if (user.is_suspended) {
    throw new Error("Your account has been suspended.");
  }

  // Derive initial display name (e.g. "Priya S." or chosen display name)
  let displayName = user.community_profile?.display_name;
  if (!displayName) {
    const parts = user.full_name.trim().split(/\s+/);
    if (parts.length > 1) {
      displayName = `${parts[0]} ${parts[parts.length - 1][0]}.`;
    } else {
      displayName = parts[0] || "Member";
    }
  }

  const isModerator =
    user.role === "ADMIN" ||
    user.role === "MODERATOR" ||
    user.community_profile?.is_moderator === true;
  const status = user.community_profile?.status || "NOT_APPLIED";

  return {
    user,
    profile: user.community_profile,
    displayName,
    isModerator,
    status,
  };
}

// 3. Authorization helper: Requires APPROVED member status
async function requireApprovedMember(db: any, userId: string) {
  const auth = await getAuthUserWithCommunity(db, userId);
  if (auth.status !== "APPROVED") {
    throw new Error(
      auth.status === "PENDING"
        ? "Your membership application to Her Community is currently under moderator review."
        : auth.status === "SUSPENDED"
          ? "Your community access has been suspended."
          : auth.status === "REJECTED"
            ? "Your membership application was not approved."
            : "Access restricted: Her Community approved membership is required.",
    );
  }
  return auth;
}

// 4. Authorization helper: Requires Moderator/Admin role
async function requireModerator(db: any, userId: string) {
  const auth = await getAuthUserWithCommunity(db, userId);
  if (!auth.isModerator) {
    throw new Error("Forbidden: Moderator privileges required.");
  }
  return auth;
}

// 4b. Authorization helper: Verify post is published, not blocked, and circle membership holds
async function assertCanAccessPost(db: any, userId: string, postId: string) {
  const post = await db.communityPost.findUnique({
    where: { id: postId },
    select: { id: true, user_id: true, status: true, group_id: true },
  });
  if (!post || post.status !== "PUBLISHED") {
    throw new Error("Post not found or no longer available.");
  }

  const isBlocked = await db.communityBlock.findFirst({
    where: {
      OR: [
        { blocker_id: post.user_id, blocked_id: userId },
        { blocker_id: userId, blocked_id: post.user_id },
      ],
    },
  });
  if (isBlocked) {
    throw new Error("You do not have access to this post.");
  }

  if (post.group_id) {
    const isMember = await db.communityGroupMember.findUnique({
      where: { group_id_user_id: { group_id: post.group_id, user_id: userId } },
    });
    if (!isMember) {
      throw new Error("You must join this circle to interact with its posts.");
    }
  }

  return post;
}

function mapCategoryToReportEnum(category?: string | null): string {
  const normalized = (category || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const allowed: Record<string, string> = {
    poor_lighting: "POOR_LIGHTING",
    suspicious_activity: "SUSPICIOUS_ACTIVITY",
    harassment: "HARASSMENT",
    unsafe_road: "UNSAFE_ROAD",
    transport_issue: "TRANSPORT_ISSUE",
    crowded_area: "CROWDED_AREA",
    missing_person: "MISSING_PERSON",
    infrastructure: "INFRASTRUCTURE",
    safe_haven: "SAFE_HAVEN",
  };
  return allowed[normalized] || "OTHER";
}

// 5. Get dedicated membership status for client authorization gates
export const getHerCommunityMembershipStatus = createServerFn({ method: "GET" }).handler(
  async () => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    const auth = await getAuthUserWithCommunity(db, userId);

    return {
      success: true,
      userId: auth.user.id,
      displayName: auth.displayName,
      membershipStatus: auth.status,
      isModerator: auth.isModerator,
      statement: auth.profile?.statement || null,
      reviewNotes: auth.profile?.review_notes || null,
      reviewedAt: auth.profile?.reviewed_at ? auth.profile.reviewed_at.toISOString() : null,
      createdAt: auth.profile?.created_at ? auth.profile.created_at.toISOString() : null,
      guidelinesAccepted: auth.profile?.guidelines_accepted || false,
    };
  },
);

// 6. Get membership status, notification count, and current location for Her Community header
export const getHerCommunityHeaderData = createServerFn({ method: "GET" }).handler(async () => {
  const { db } = await import("./db");
  const userId = await getAuthUserId();
  const auth = await getAuthUserWithCommunity(db, userId);

  // Unread notifications count
  const unreadCount = await db.notification.count({
    where: { user_id: userId, read: false },
  });

  // Pending applications count (if moderator)
  let pendingApplicationsCount = 0;
  if (auth.isModerator) {
    pendingApplicationsCount = await db.communityMemberProfile.count({
      where: { status: "PENDING" },
    });
  }

  return {
    userId: auth.user.id,
    displayName: auth.displayName,
    profileImage: auth.user.profile_image || auth.profile?.avatar_url || null,
    locationCity: auth.user.address_city || "Kolkata",
    unreadNotifications: unreadCount,
    membershipStatus: auth.status,
    isModerator: auth.isModerator,
    pendingApplicationsCount,
    statement: auth.profile?.statement || null,
    reviewNotes: auth.profile?.review_notes || null,
    reviewedAt: auth.profile?.reviewed_at ? auth.profile.reviewed_at.toISOString() : null,
    createdAt: auth.profile?.created_at ? auth.profile.created_at.toISOString() : null,
    guidelinesAccepted: auth.profile?.guidelines_accepted || false,
    bio: auth.profile?.bio || null,
  };
});

// 7. Apply for Her Community Membership
export const applyForHerCommunity = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      displayName: z.string().trim().min(2, "Display name must be at least 2 characters").max(40),
      statement: z
        .string()
        .trim()
        .min(
          20,
          "Please share a brief statement of why you wish to join Her Community (min 20 characters)",
        )
        .max(1000),
      guidelinesAccepted: z.literal(true, {
        errorMap: () => ({ message: "You must review and agree to community safety guidelines." }),
      }),
      eligibilityDeclared: z.literal(true, {
        errorMap: () => ({
          message: "You must confirm the community eligibility declaration.",
        }),
      }),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid application data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();

    const existing = await db.communityMemberProfile.findUnique({
      where: { user_id: userId },
    });

    if (existing && existing.status === "APPROVED") {
      return { success: true, status: "APPROVED", message: "You are already an approved member." };
    }

    if (existing && existing.status === "PENDING") {
      return {
        success: true,
        status: "PENDING",
        message: "Your application is already submitted and under moderator review.",
      };
    }

    if (existing && existing.status === "SUSPENDED") {
      throw new Error(
        "Your account has been suspended from Her Community. Contact safety support.",
      );
    }

    const updated = await db.communityMemberProfile.upsert({
      where: { user_id: userId },
      create: {
        user_id: userId,
        display_name: data.displayName,
        statement: data.statement,
        guidelines_accepted: data.guidelinesAccepted,
        status: "PENDING",
      },
      update: {
        display_name: data.displayName,
        statement: data.statement,
        guidelines_accepted: data.guidelinesAccepted,
        status: "PENDING",
        review_notes: null,
      },
    });

    return {
      success: true,
      status: updated.status,
      displayName: updated.display_name,
      message: "Application submitted for moderator review.",
    };
  });

// 8. Moderator review of application (with audit log recording)
export const reviewCommunityApplication = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      targetUserId: z.string().uuid(),
      decision: z.enum(["APPROVED", "REJECTED", "SUSPENDED"]),
      notes: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid review data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireModerator(db, userId);

    if (data.targetUserId === userId) {
      throw new Error("Moderators cannot modify their own membership record.");
    }

    const currentProfile = await db.communityMemberProfile.findUnique({
      where: { user_id: data.targetUserId },
    });
    if (!currentProfile) {
      throw new Error("Target user profile not found.");
    }

    const previousStatus = currentProfile.status;

    const updated = await db.communityMemberProfile.update({
      where: { user_id: data.targetUserId },
      data: {
        status: data.decision,
        reviewed_by_id: userId,
        reviewed_at: new Date(),
        review_notes: data.notes?.trim() || null,
      },
    });

    // Write persistent audit log record
    await db.communityMembershipAuditLog.create({
      data: {
        profile_id: updated.id,
        user_id: data.targetUserId,
        reviewer_id: userId,
        previous_status: previousStatus,
        new_status: data.decision,
        notes: data.notes?.trim() || null,
      },
    });

    // Notify user
    await db.notification.create({
      data: {
        user_id: data.targetUserId,
        title: `Her Community: Application ${data.decision.toLowerCase()}`,
        message:
          data.decision === "APPROVED"
            ? "Welcome to Her Community! You now have verified access to circles, discussions, and chat rooms."
            : data.decision === "SUSPENDED"
              ? `Your Her Community access has been suspended: ${data.notes || "Guidelines violation"}`
              : `Your Her Community application status has been updated: ${data.notes || "Not approved at this time"}`,
      },
    });

    return { success: true, updatedStatus: updated.status };
  });

// 9. List applications for moderators
export const listCommunityApplications = createServerFn({ method: "GET" })
  .validator((d: { status?: string } | undefined) => d || {})
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireModerator(db, userId);

    const statusFilter = (data?.status as any) || "PENDING";
    const applications = await db.communityMemberProfile.findMany({
      where: statusFilter === "ALL" ? {} : { status: statusFilter },
      orderBy: { created_at: "desc" },
      select: {
        id: true,
        user_id: true,
        display_name: true,
        status: true,
        statement: true,
        created_at: true,
        reviewed_at: true,
        review_notes: true,
        user: {
          select: {
            full_name: true,
            address_city: true,
            created_at: true,
          },
        },
      },
    });

    return { success: true, applications };
  });

// 10. List moderation audit logs
export const listCommunityMembershipAuditLogs = createServerFn({ method: "GET" }).handler(
  async () => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireModerator(db, userId);

    const logs = await db.communityMembershipAuditLog.findMany({
      orderBy: { created_at: "desc" },
      take: 50,
      include: {
        reviewer: { select: { id: true, full_name: true, email: true } },
        user: { select: { id: true, full_name: true, address_city: true } },
      },
    });

    return {
      success: true,
      logs: logs.map((l: any) => ({
        id: l.id,
        userId: l.user_id,
        userName: l.user?.full_name || "Unknown",
        userCity: l.user?.address_city || "Not specified",
        reviewerId: l.reviewer_id,
        reviewerName: l.reviewer?.full_name || "Moderator",
        previousStatus: l.previous_status,
        newStatus: l.new_status,
        notes: l.notes,
        createdAt: l.created_at.toISOString(),
      })),
    };
  },
);

// 9. Update privacy settings / community display name
export const updateCommunityPrivacy = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      displayName: z.string().trim().min(2).max(40),
      bio: z.string().max(200).optional(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid input");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();

    const profile = await db.communityMemberProfile.upsert({
      where: { user_id: userId },
      create: {
        user_id: userId,
        display_name: data.displayName,
        bio: data.bio || null,
        status: "NOT_APPLIED",
      },
      update: {
        display_name: data.displayName,
        bio: data.bio || null,
      },
    });

    return { success: true, displayName: profile.display_name };
  });

async function ensureDefaultCommunityCircles(db: any, adminUserId?: string) {
  try {
    const existingCount = await db.communityGroup.count();
    if (existingCount > 0) return;

    const creatorId =
      adminUserId ||
      (await db.user.findFirst({ where: { role: "ADMIN" }, select: { id: true } }))?.id ||
      (await db.user.findFirst({ select: { id: true } }))?.id;

    if (!creatorId) return;

    const circles = [
      {
        name: "Kolkata Safe Commute",
        slug: "kolkata-safe-commute",
        description:
          "Daily coordination for female commuters across Kolkata metro, bus, and suburban routes.",
        is_private: false,
        created_by_id: creatorId,
      },
      {
        name: "Campus Safety Network",
        slug: "campus-safety-network",
        description:
          "Peer support and late-evening escort coordination for university and college students.",
        is_private: false,
        created_by_id: creatorId,
      },
      {
        name: "Night Shift Workers Circle",
        slug: "night-shift-workers",
        description:
          "Late evening and early morning transit updates, cab sharing, and safety alerts.",
        is_private: false,
        created_by_id: creatorId,
      },
      {
        name: "Salt Lake & New Town Techies",
        slug: "salt-lake-new-town-techies",
        description: "IT corridor commuters sharing real-time route conditions and cab pooling.",
        is_private: false,
        created_by_id: creatorId,
      },
    ];

    for (const c of circles) {
      await db.communityGroup.upsert({
        where: { slug: c.slug },
        create: c,
        update: {},
      });
    }
  } catch {
    // Non-fatal
  }
}

// 10. List Circles / Groups
export const getCommunityCircles = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const { db } = await import("./db");
    const { isAdminPortalRole } = await import("./admin-rbac");
    const { isDemoGroupRecord } = await import("./group-join-requests-impl.server");
    const userId = await getAuthUserId();
    const auth = await requireApprovedMember(db, userId);


    await ensureDefaultCommunityCircles(db, userId);

    const groups = await db.communityGroup.findMany({
      orderBy: { created_at: "asc" },
      include: {
        creator: {
          select: { id: true, role: true },
        },
        _count: {
          select: {
            members: true,
            messages: { where: { status: "ACTIVE" } },
          },
        },
        members: {
          where: { user_id: userId },
          select: { id: true, role: true },
        },
        join_requests: {
          where: { requester_id: userId },
          orderBy: { created_at: "desc" },
          take: 1,
          select: { id: true, status: true },
        },
        read_states: {
          where: { user_id: userId },
          select: { last_read_at: true },
        },
      },
    });

    const isPlatformOrCommunityAdmin = isAdminPortalRole(auth.user.role) || auth.isModerator;

    // Calculate unread count & pending management counts per group
    const circlesWithUnread = await Promise.all(
      groups.map(async (g) => {
        const isMember = g.members.length > 0;
        const memberRole = g.members[0]?.role;
        const isCreator = g.created_by_id === userId;
        const canManageRequests =
          isCreator ||
          memberRole === "ADMIN" ||
          memberRole === "MODERATOR" ||
          (isPlatformOrCommunityAdmin && isAdminPortalRole(g.creator?.role));

        let unreadCount = 0;
        if (isMember) {
          const lastRead = g.read_states[0]?.last_read_at || new Date(0);
          unreadCount = await db.communityChatMessage.count({
            where: {
              group_id: g.id,
              status: "ACTIVE",
              created_at: { gt: lastRead },
              sender_id: { not: userId },
            },
          });
        }

        const pendingRequestsCount = canManageRequests
          ? await db.groupJoinRequest.count({
              where: { group_id: g.id, status: "PENDING" },
            })
          : 0;

        const latestReq = g.join_requests[0] || null;

        return {
          id: g.id,
          name: g.name,
          slug: g.slug,
          description: g.description,
          imageUrl: g.image_url,
          isPrivate: g.is_private,
          isDemoGroup: isDemoGroupRecord(g),
          memberCount: g._count.members,
          isMember,
          isCreator,
          canManageRequests,
          joinRequestStatus: isMember ? null : latestReq?.status || null,
          pendingRequestId: !isMember && latestReq?.status === "PENDING" ? latestReq.id : null,
          pendingRequestsCount,
          unreadCount,
        };
      }),
    );

    return { success: true, circles: circlesWithUnread };
  } catch (err: any) {
    console.error("[getCommunityCircles Error]", err);
    if (err?.message && (err.message.includes("membership") || err.message.includes("approved"))) {
      throw err;
    }
    throw new Error("Couldn't load community circles. Please try again.");
  }
});

// 11. Create a Circle / Group
export const createCommunityCircle = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      name: z.string().trim().min(3, "Group name must be at least 3 characters").max(50),
      description: z.string().trim().min(10, "Please describe the circle's purpose").max(250),
      imageUrl: z.string().url().optional().or(z.literal("")),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid group data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);


    const slug = data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    const existing = await db.communityGroup.findUnique({
      where: { slug },
    });
    if (existing) {
      throw new Error("A group with a similar name already exists.");
    }

    const group = await db.communityGroup.create({
      data: {
        name: data.name,
        slug,
        description: data.description,
        image_url: data.imageUrl || null,
        created_by_id: userId,
        members: {
          create: {
            user_id: userId,
            role: "ADMIN",
          },
        },
      },
    });

    return { success: true, group: { id: group.id, name: group.name, slug: group.slug } };
  });

// 12. Join / Leave Circle
export const toggleCircleMembership = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({ groupId: z.string().uuid() });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid group ID");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);


    const existingMember = await db.communityGroupMember.findUnique({
      where: { group_id_user_id: { group_id: data.groupId, user_id: userId } },
    });

    if (existingMember) {
      await db.communityGroupMember.delete({
        where: { id: existingMember.id },
      });
      return { success: true, isMember: false };
    } else {
      throw new Error(
        "Direct joining is disabled. Please submit a join request for creator or administrator approval.",
      );
    }
  });

// 13. Live Chat Preview for Left Column
export const getLiveChatPreview = createServerFn({ method: "GET" }).handler(async () => {
  const { db } = await import("./db");
  const userId = await getAuthUserId();
  await requireApprovedMember(db, userId);

  // Find user's joined groups
  const userMemberships = await db.communityGroupMember.findMany({
    where: { user_id: userId },
    select: { group_id: true },
  });

  if (userMemberships.length === 0) {
    return { success: true, group: null, messages: [] };
  }

  const groupIds = userMemberships.map((m) => m.group_id);

  // Find latest message across these groups
  const latestMessage = await db.communityChatMessage.findFirst({
    where: {
      group_id: { in: groupIds },
      status: "ACTIVE",
    },
    orderBy: { created_at: "desc" },
    select: { group_id: true },
  });

  const targetGroupId = latestMessage ? latestMessage.group_id : groupIds[0];

  const group = await db.communityGroup.findUnique({
    where: { id: targetGroupId },
    select: { id: true, name: true, slug: true },
  });

  if (!group) {
    return { success: true, group: null, messages: [] };
  }

  // Get blocked users
  const blocks = await db.communityBlock.findMany({
    where: { blocker_id: userId },
    select: { blocked_id: true },
  });
  const blockedIds = blocks.map((b) => b.blocked_id);

  // Get last 3 messages from this group
  const recentMessages = await db.communityChatMessage.findMany({
    where: {
      group_id: targetGroupId,
      status: "ACTIVE",
      sender_id: { notIn: blockedIds },
    },
    orderBy: { created_at: "desc" },
    take: 3,
    include: {
      sender: {
        select: {
          id: true,
          community_profile: { select: { display_name: true, avatar_url: true } },
        },
      },
    },
  });

  const formattedMessages = recentMessages.reverse().map((m) => {
    const name = m.sender.community_profile?.display_name || "Community Member";
    return {
      id: m.id,
      content: m.content,
      senderId: m.sender.id,
      senderName: name,
      senderAvatar: m.sender.community_profile?.avatar_url || null,
      isCurrentUser: m.sender.id === userId,
      createdAt: m.created_at.toISOString(),
    };
  });

  return {
    success: true,
    group,
    messages: formattedMessages,
  };
});

// 14. Group Chat Messages (for Chat Rooms tab)
export const getGroupChatMessages = createServerFn({ method: "GET" })
  .validator((d: { groupId: string; cursor?: string; limit?: number }) => d)
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);


    // Verify user is member of this group
    const isMember = await db.communityGroupMember.findUnique({
      where: { group_id_user_id: { group_id: data.groupId, user_id: userId } },
    });
    if (!isMember) {
      throw new Error("You must join this circle before viewing or sending messages.");
    }

    const limit = Math.min(50, data.limit || 30);

    // Blocked users
    const blocks = await db.communityBlock.findMany({
      where: { blocker_id: userId },
      select: { blocked_id: true },
    });
    const blockedIds = blocks.map((b) => b.blocked_id);

    const where: any = {
      group_id: data.groupId,
      status: "ACTIVE",
      sender_id: { notIn: blockedIds },
    };

    if (data.cursor) {
      where.created_at = { lt: new Date(data.cursor) };
    }

    const messages = await db.communityChatMessage.findMany({
      where,
      orderBy: { created_at: "desc" },
      take: limit + 1,
      include: {
        sender: {
          select: {
            id: true,
            community_profile: {
              select: { display_name: true, avatar_url: true, is_moderator: true },
            },
          },
        },
      },
    });

    const hasMore = messages.length > limit;
    const items = hasMore ? messages.slice(0, limit) : messages;

    const formatted = items.reverse().map((m) => {
      const name = m.sender.community_profile?.display_name || "Community Member";
      return {
        id: m.id,
        content: m.content,
        senderId: m.sender.id,
        senderName: name,
        senderAvatar: m.sender.community_profile?.avatar_url || null,
        isModerator: m.sender.community_profile?.is_moderator || false,
        isCurrentUser: m.sender.id === userId,
        createdAt: m.created_at.toISOString(),
      };
    });

    // Update read state
    await db.communityChatReadState.upsert({
      where: { group_id_user_id: { group_id: data.groupId, user_id: userId } },
      create: { group_id: data.groupId, user_id: userId, last_read_at: new Date() },
      update: { last_read_at: new Date() },
    });

    return {
      success: true,
      messages: formatted,
      nextCursor: hasMore ? items[0]?.created_at.toISOString() : null,
    };
  });

// 15. Send Chat Message
export const sendGroupChatMessage = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      groupId: z.string().uuid(),
      content: z.string().trim().min(1, "Message cannot be empty").max(2000, "Message is too long"),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid message");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);


    // Verify membership
    const isMember = await db.communityGroupMember.findUnique({
      where: { group_id_user_id: { group_id: data.groupId, user_id: userId } },
    });
    if (!isMember) {
      throw new Error("You must join this circle before posting messages.");
    }

    // Rate limit
    if (!(await checkRateLimit(userId, 15, 60000, "community_chat"))) {
      throw new Error("Rate limit reached. Please wait a moment before sending more messages.");
    }

    const message = await db.communityChatMessage.create({
      data: {
        group_id: data.groupId,
        sender_id: userId,
        content: data.content,
      },
      include: {
        sender: {
          select: {
            id: true,
            community_profile: { select: { display_name: true, avatar_url: true } },
          },
        },
      },
    });

    const name = message.sender.community_profile?.display_name || "Community Member";

    return {
      success: true,
      message: {
        id: message.id,
        content: message.content,
        senderId: message.sender.id,
        senderName: name,
        senderAvatar: message.sender.community_profile?.avatar_url || null,
        isCurrentUser: true,
        createdAt: message.created_at.toISOString(),
      },
    };
  });

// 16. List Community Feed Posts
export const getCommunityFeed = createServerFn({ method: "GET" })
  .validator(
    (
      d:
        | {
            filter?: "ALL" | "FOLLOWING" | "NEARBY";
            tab?: "FEED" | "SAVED" | "MY_POSTS";
            groupId?: string;
            userLat?: number;
            userLng?: number;
            cursor?: string;
            limit?: number;
          }
        | undefined,
    ) => d || {},
  )
  .handler(async ({ data }) => {
    try {
      const { db } = await import("./db");
      const userId = await getAuthUserId();
      await requireApprovedMember(db, userId);


      const filter = data?.filter || "ALL";
      const tab = data?.tab || "FEED";
      const limit = Math.min(30, data?.limit || 15);

      // Shared typed include for community posts and their relations (strictly preserving privacy)
      const postInclude = {
        user: {
          select: {
            id: true,
            community_profile: {
              select: { display_name: true, avatar_url: true, is_moderator: true },
            },
          },
        },
        group: { select: { id: true, name: true, slug: true } },
        reactions: { where: { user_id: userId } },
        bookmarks: { where: { user_id: userId } },
        attachments: {
          select: {
            id: true,
            storage_key: true,
            file_name: true,
            mime_type: true,
            file_size: true,
            alt_text: true,
            width: true,
            height: true,
          },
        },
      };

      // 1. Fetch blocked users (bidirectional)
      const [blocksInitiated, blocksReceived] = await Promise.all([
        db.communityBlock.findMany({
          where: { blocker_id: userId },
          select: { blocked_id: true },
        }),
        db.communityBlock.findMany({
          where: { blocked_id: userId },
          select: { blocker_id: true },
        }),
      ]);
      const excludedUserIds = Array.from(
        new Set([
          ...blocksInitiated.map((b: any) => b.blocked_id),
          ...blocksReceived.map((b: any) => b.blocker_id),
        ]),
      );

      // Following list
      const following = await db.communityFollow.findMany({
        where: { follower_id: userId },
        select: { following_id: true },
      });
      const followingIds = following.map((f: any) => f.following_id);

      // 2. Audience & Circle Access Enforcement
      if (data?.groupId) {
        const isMember = await db.communityGroupMember.findUnique({
          where: { group_id_user_id: { group_id: data.groupId, user_id: userId } },
        });
        if (!isMember) {
          throw new Error("You must join this circle before viewing its discussions.");
        }
      }

      const where: any = {
        status: "PUBLISHED",
        user_id: { notIn: excludedUserIds },
      };

      if (data?.groupId) {
        where.group_id = data.groupId;
      } else if (tab !== "SAVED" && tab !== "MY_POSTS") {
        // Global Community Feed only surfaces public community posts
        where.group_id = null;
      }

      if (tab === "SAVED") {
        where.bookmarks = { some: { user_id: userId } };
      } else if (tab === "MY_POSTS") {
        where.user_id = userId;
      } else if (filter === "FOLLOWING") {
        where.user_id = { in: followingIds.length > 0 ? followingIds : ["none"] };
      } else if (filter === "NEARBY") {
        where.OR = [
          { location_name: { not: null } },
          { latitude: { not: null }, longitude: { not: null } },
        ];
      }

      if (data?.cursor) {
        where.created_at = { lt: new Date(data.cursor) };
      }

      // 1. Fetch pinned posts if filter is ALL and first page
      let pinnedPosts: any[] = [];
      if (filter === "ALL" && tab === "FEED" && !data?.cursor && !data?.groupId) {
        pinnedPosts = await db.communityPost.findMany({
          where: {
            is_pinned: true,
            status: "PUBLISHED",
            group_id: null,
            user_id: { notIn: excludedUserIds },
          },
          orderBy: { pinned_at: "desc" },
          include: postInclude,
        });
      }

      // 2. Fetch normal posts
      const normalWhere =
        tab === "FEED" && filter === "ALL" && !data?.groupId
          ? { ...where, is_pinned: false }
          : where;
      const posts = await db.communityPost.findMany({
        where: normalWhere,
        orderBy: { created_at: "desc" },
        take: limit + 1,
        include: postInclude,
      });

      const hasMore = posts.length > limit;
      const items = hasMore ? posts.slice(0, limit) : posts;

      const formatPost = async (p: any) => {
        const authorName = p.user.community_profile?.display_name || "Community Member";
        const isFollowing = followingIds.includes(p.user.id);

        const formattedAttachments = await Promise.all(
          (p.attachments || []).map(async (att: any) => ({
            id: att.id,
            fileName: att.file_name,
            mimeType: att.mime_type,
            fileSize: att.file_size,
            altText: att.alt_text || "Community photo",
            url: await getAuthorizedMediaSignedUrl(att.storage_key, userId, p.id),
          })),
        );

        return {
          id: p.id,
          author: {
            id: p.user.id,
            name: authorName,
            avatarUrl: p.user.community_profile?.avatar_url || null,
            isModerator: p.user.community_profile?.is_moderator || false,
          },
          title: p.title,
          content: p.content,
          postType: p.post_type,
          category: p.category,
          locationName: p.location_name,
          latitude: p.latitude,
          longitude: p.longitude,
          incidentTime: p.incident_time ? p.incident_time.toISOString() : null,
          evidenceUrl: p.evidence_url,
          newsUrl: p.news_url,
          newsTitle: p.news_title,
          newsSource: p.news_source,
          verificationStatus: p.verification_status,
          isPinned: p.is_pinned,
          supportCount: p.support_count,
          commentCount: p.comment_count,
          hasSupported: p.reactions.length > 0,
          hasSaved: p.bookmarks.length > 0,
          isOwner: p.user.id === userId,
          isFollowingAuthor: isFollowing,
          group: p.group ? { id: p.group.id, name: p.group.name, slug: p.group.slug } : null,
          audience: p.audience || (p.group_id ? "CIRCLE" : "ALL_MEMBERS"),
          attachments: formattedAttachments,
          editedAt: p.edited_at ? p.edited_at.toISOString() : null,
          createdAt: p.created_at.toISOString(),
        };
      };

      const formattedPinned = await Promise.all(pinnedPosts.map(formatPost));
      const formattedPosts = await Promise.all(items.map(formatPost));

      return {
        success: true,
        pinnedPosts: formattedPinned,
        posts: formattedPosts,
        nextCursor: hasMore ? items[items.length - 1]?.created_at.toISOString() : null,
      };
    } catch (err: any) {
      console.error("[getCommunityFeed Error]", err);
      if (
        err?.message &&
        (err.message.includes("You must join this circle") ||
          err.message.includes("membership") ||
          err.message.includes("approved"))
      ) {
        throw err;
      }
      throw new Error("Couldn't load community posts. Please try again.");
    }
  });

// 17. Create Community Post
export const createCommunityPost = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      postType: z.enum(["DISCUSSION", "SAFETY_REPORT", "NEWS_SHARE"]),
      content: z
        .string()
        .trim()
        .max(5000, "Caption cannot exceed 5,000 characters")
        .optional()
        .default(""),
      title: z.string().trim().max(150).optional(),
      category: z.string().trim().max(50).optional(),
      groupId: z.string().uuid().optional().nullable(),
      pendingAttachmentIds: z.array(z.string().uuid()).max(5).optional(),
      locationName: z.string().trim().max(100).optional().nullable(),
      latitude: z.number().optional().nullable(),
      longitude: z.number().optional().nullable(),
      incidentTime: z.string().optional().nullable(),
      evidenceUrl: z.string().url().optional().nullable(),
      newsUrl: z.string().url().optional().nullable(),
      newsTitle: z.string().trim().max(200).optional().nullable(),
      newsSource: z.string().trim().max(100).optional().nullable(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid post data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    const auth = await requireApprovedMember(db, userId);

    const attachmentIds = data.pendingAttachmentIds || [];
    const hasAttachments = attachmentIds.length > 0;
    const effectiveContent = data.content.trim();
    const hasText =
      effectiveContent.length > 0 || Boolean(data.title && data.title.trim().length > 0);

    if (!hasText && !hasAttachments) {
      throw new Error("Post must include either a caption or at least one photo.");
    }

    // Validate specific types
    if (data.postType === "SAFETY_REPORT") {
      if (!data.title || data.title.trim().length < 5) {
        throw new Error("Safety report title must be at least 5 characters.");
      }
      if (!data.locationName || !data.locationName.trim()) {
        throw new Error("Approximate location is required for a safety report.");
      }
    } else if (data.postType === "NEWS_SHARE") {
      if (!data.newsUrl) {
        throw new Error("Source URL is required to share news.");
      }
      const { validateSafeUrl } = await import("./ssrf");
      const safe = await validateSafeUrl(data.newsUrl);
      if (!safe.valid) {
        throw new Error(safe.error || "Invalid or restricted news URL.");
      }
    }

    // If posting to a circle, verify membership
    if (data.groupId) {
      const isMember = await db.communityGroupMember.findUnique({
        where: { group_id_user_id: { group_id: data.groupId, user_id: userId } },
      });
      if (!isMember) {
        throw new Error("You must join this circle before posting in it.");
      }
    }

    // Rate limit
    if (!(await checkRateLimit(userId, 10, 60000, "community_post"))) {
      throw new Error("Please wait a minute before publishing more posts.");
    }

    // Duplicate submission guard (5-second window)
    const fiveSecondsAgo = new Date(Date.now() - 5000);
    const recentDuplicate = await db.communityPost.findFirst({
      where: {
        user_id: userId,
        content: effectiveContent,
        created_at: { gte: fiveSecondsAgo },
      },
    });
    if (recentDuplicate) {
      return {
        success: true,
        postId: recentDuplicate.id,
        message: "Post published to Her Community.",
      };
    }

    // Verify pending attachments belong to user
    const pendingMedia = hasAttachments
      ? await db.communityPendingMedia.findMany({
          where: {
            id: { in: attachmentIds },
            user_id: userId,
            status: "PENDING",
          },
        })
      : [];

    // If safety report, also create or link a CommunityReport so it shows up in safety maps
    let linkedReportId: string | null = null;
    if (data.postType === "SAFETY_REPORT") {
      try {
        const commReport = await db.communityReport.create({
          data: {
            user_id: userId,
            category: mapCategoryToReportEnum(data.category) as any,
            title: data.title || "Community Safety Report",
            description: effectiveContent || data.title || "Safety Report",
            location_name: data.locationName || null,
            latitude: data.latitude || null,
            longitude: data.longitude || null,
            status: "PENDING",
            severity: "MODERATE",
            evidence_url: data.evidenceUrl || null,
          },
        });
        linkedReportId = commReport.id;
      } catch (err) {
        console.warn("Could not create linked community report record:", err);
      }
    }

    const post = await db.$transaction(async (tx: any) => {
      const p = await tx.communityPost.create({
        data: {
          user_id: userId,
          group_id: data.groupId || null,
          audience: data.groupId ? "CIRCLE" : "ALL_MEMBERS",
          community_report_id: linkedReportId,
          post_type: data.postType,
          title: data.title || null,
          content: effectiveContent,
          category:
            data.category || (data.postType === "SAFETY_REPORT" ? "Safety report" : "Local update"),
          location_name: data.locationName || null,
          latitude: data.latitude || null,
          longitude: data.longitude || null,
          incident_time: data.incidentTime ? new Date(data.incidentTime) : null,
          evidence_url: data.evidenceUrl || null,
          news_url: data.newsUrl || null,
          news_title: data.newsTitle || null,
          news_source: data.newsSource || null,
          verification_status: data.postType === "SAFETY_REPORT" ? "UNVERIFIED" : "VERIFIED",
          status: "PUBLISHED",
          attachments: {
            create: pendingMedia.map((m: any) => ({
              storage_key: m.storage_key,
              file_name: m.file_name,
              mime_type: m.mime_type,
              file_size: m.file_size,
              alt_text: m.alt_text,
            })),
          },
        },
      });

      if (pendingMedia.length > 0) {
        await tx.communityPendingMedia.updateMany({
          where: { id: { in: pendingMedia.map((m: any) => m.id) } },
          data: { status: "ATTACHED" },
        });
      }

      return p;
    });

    return {
      success: true,
      postId: post?.id || "post-" + Date.now(),
      message: "Post published to Her Community.",
    };
  });

// 18. Toggle Support (Reactions)
export const togglePostSupport = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({ postId: z.string().uuid() });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid post ID");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    if (!(await checkRateLimit(userId, 30, 60000, "community_react"))) {
      throw new Error("You are reacting too quickly. Please wait a moment.");
    }
    const auth = await requireApprovedMember(db, userId);
    const targetPost = await assertCanAccessPost(db, userId, data.postId);

    const existing = await db.communityPostReaction.findUnique({
      where: {
        post_id_user_id_reaction_type: {
          post_id: data.postId,
          user_id: userId,
          reaction_type: "SUPPORT",
        },
      },
    });

    if (existing) {
      await db.$transaction([
        db.communityPostReaction.delete({ where: { id: existing.id } }),
        db.communityPost.update({
          where: { id: data.postId },
          data: { support_count: { decrement: 1 } },
        }),
      ]);
      return { success: true, supported: false };
    } else {
      await db.$transaction([
        db.communityPostReaction.create({
          data: { post_id: data.postId, user_id: userId, reaction_type: "SUPPORT" },
        }),
        db.communityPost.update({
          where: { id: data.postId },
          data: { support_count: { increment: 1 } },
        }),
      ]);

      if (targetPost && targetPost.user_id !== userId) {
        try {
          await db.notification.create({
            data: {
              user_id: targetPost.user_id,
              title: "Her Community Support",
              message: `${auth.displayName} supported your community post.`,
            },
          });
        } catch {
          // Notification non-critical
        }
      }

      return { success: true, supported: true };
    }
  });

// 19. Toggle Bookmark
export const togglePostBookmark = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({ postId: z.string().uuid() });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid post ID");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);

    await assertCanAccessPost(db, userId, data.postId);

    const existing = await db.communityPostBookmark.findUnique({
      where: { post_id_user_id: { post_id: data.postId, user_id: userId } },
    });

    if (existing) {
      await db.communityPostBookmark.delete({ where: { id: existing.id } });
      return { success: true, saved: false };
    } else {
      await db.communityPostBookmark.create({
        data: { post_id: data.postId, user_id: userId },
      });
      return { success: true, saved: true };
    }
  });

// 20. Post Comments
export const getPostComments = createServerFn({ method: "GET" })
  .validator((d: { postId: string }) => d)
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);

    await assertCanAccessPost(db, userId, data.postId);

    // Bidirectional blocked users
    const [blocksInitiated, blocksReceived] = await Promise.all([
      db.communityBlock.findMany({
        where: { blocker_id: userId },
        select: { blocked_id: true },
      }),
      db.communityBlock.findMany({
        where: { blocked_id: userId },
        select: { blocker_id: true },
      }),
    ]);
    const blockedIds = Array.from(
      new Set([
        ...blocksInitiated.map((b: any) => b.blocked_id),
        ...blocksReceived.map((b: any) => b.blocker_id),
      ]),
    );

    const comments = await db.communityPostComment.findMany({
      where: {
        post_id: data.postId,
        status: "ACTIVE",
        user_id: { notIn: blockedIds },
      },
      orderBy: { created_at: "asc" },
      include: {
        user: {
          select: {
            id: true,
            community_profile: { select: { display_name: true, avatar_url: true } },
          },
        },
      },
    });

    const formatted = comments.map((c) => {
      const authorName = c.user.community_profile?.display_name || "Community Member";

      return {
        id: c.id,
        content: c.content,
        author: {
          id: c.user.id,
          name: authorName,
          avatarUrl: c.user.community_profile?.avatar_url || null,
        },
        isOwner: c.user.id === userId,
        createdAt: c.created_at.toISOString(),
      };
    });

    return { success: true, comments: formatted };
  });

// 21. Add Post Comment
export const createPostComment = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      postId: z.string().uuid(),
      content: z.string().trim().min(1, "Comment cannot be empty").max(1000),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid comment data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    if (!(await checkRateLimit(userId, 15, 60000, "community_comment"))) {
      throw new Error("Please wait a moment before posting more comments.");
    }
    const auth = await requireApprovedMember(db, userId);
    const post = await assertCanAccessPost(db, userId, data.postId);

    const comment = await db.$transaction(async (tx: any) => {
      const c = await tx.communityPostComment.create({
        data: {
          post_id: data.postId,
          user_id: userId,
          content: data.content,
        },
        include: {
          user: {
            select: {
              id: true,
              community_profile: { select: { display_name: true, avatar_url: true } },
            },
          },
        },
      });

      await tx.communityPost.update({
        where: { id: data.postId },
        data: { comment_count: { increment: 1 } },
      });

      return c;
    });

    // Notify post author if not commenting on own post
    if (post.user_id !== userId) {
      try {
        await db.notification.create({
          data: {
            user_id: post.user_id,
            title: "Her Community Comment",
            message: `${auth.displayName} commented on your post: "${data.content.slice(0, 50)}${data.content.length > 50 ? "..." : ""}"`,
          },
        });
      } catch {
        // Notification non-critical
      }
    }

    const authorName = comment.user.community_profile?.display_name || "Community Member";

    return {
      success: true,
      comment: {
        id: comment.id,
        content: comment.content,
        author: {
          id: comment.user.id,
          name: authorName,
          avatarUrl: comment.user.community_profile?.avatar_url || null,
        },
        isOwner: true,
        createdAt: comment.created_at.toISOString(),
      },
    };
  });

// 22. Edit Post Comment
export const editPostComment = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      commentId: z.string().uuid(),
      content: z.string().trim().min(1, "Comment cannot be empty").max(1000),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid comment update");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);


    const comment = await db.communityPostComment.findUnique({
      where: { id: data.commentId },
    });
    if (!comment || comment.status !== "ACTIVE") {
      throw new Error("Comment not found or no longer active.");
    }
    if (comment.user_id !== userId) {
      throw new Error("You can only edit your own comments.");
    }
    await assertCanAccessPost(db, userId, comment.post_id);

    const updated = await db.communityPostComment.update({
      where: { id: data.commentId },
      data: {
        content: data.content,
        edited_at: new Date(),
      },
    });

    return {
      success: true,
      commentId: updated.id,
      content: updated.content,
      editedAt: updated.edited_at?.toISOString() || null,
    };
  });

// 23. Delete Post Comment
export const deletePostComment = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      commentId: z.string().uuid(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid comment ID");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    const auth = await requireApprovedMember(db, userId);

    const comment = await db.communityPostComment.findUnique({
      where: { id: data.commentId },
      include: {
        post: { select: { user_id: true } },
      },
    });
    if (!comment || comment.status !== "ACTIVE") {
      throw new Error("Comment not found.");
    }

    const canDelete =
      comment.user_id === userId || comment.post.user_id === userId || auth.isModerator;

    if (!canDelete) {
      throw new Error("You do not have permission to delete this comment.");
    }

    await db.$transaction([
      db.communityPostComment.update({
        where: { id: data.commentId },
        data: { status: "REMOVED" },
      }),
      db.communityPost.update({
        where: { id: comment.post_id },
        data: { comment_count: { decrement: 1 } },
      }),
    ]);

    if (auth.isModerator && comment.user_id !== userId) {
      try {
        await db.adminAuditLog.create({
          data: {
            admin_user_id: userId,
            action: "COMMUNITY_COMMENT_REMOVED",
            target_type: "CommunityPostComment",
            target_id: data.commentId,
            details_json: { postId: comment.post_id, authorId: comment.user_id },
          },
        });
      } catch {
        // Non-critical audit write fallback
      }
    }

    return { success: true, commentId: data.commentId };
  });

// 24. Edit Community Post Caption
export const editCommunityPostCaption = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      postId: z.string().uuid(),
      caption: z.string().trim().max(5000, "Caption cannot exceed 5,000 characters"),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid edit data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    const auth = await requireApprovedMember(db, userId);

    const post = await db.communityPost.findUnique({
      where: { id: data.postId },
      include: { attachments: true },
    });
    if (!post || post.status !== "PUBLISHED") {
      throw new Error("Post not found or no longer published.");
    }

    if (post.user_id !== userId && !auth.isModerator) {
      throw new Error("You can only edit your own posts.");
    }

    // Must have either caption or photo
    if (data.caption.trim().length === 0 && (!post.attachments || post.attachments.length === 0)) {
      throw new Error("Post caption cannot be empty when there are no photo attachments.");
    }

    const updated = await db.communityPost.update({
      where: { id: data.postId },
      data: {
        content: data.caption.trim(),
        edited_at: new Date(),
      },
    });

    return {
      success: true,
      postId: updated.id,
      content: updated.content,
      editedAt: updated.edited_at?.toISOString() || null,
    };
  });

// 22. Follow / Unfollow Member
export const toggleFollowMember = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({ targetUserId: z.string().uuid() });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid user ID");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    if (userId === data.targetUserId) {
      throw new Error("You cannot follow yourself.");
    }
    await requireApprovedMember(db, userId);

    const targetProfile = await db.communityMemberProfile.findUnique({
      where: { user_id: data.targetUserId },
      select: { status: true },
    });
    if (!targetProfile || targetProfile.status !== "APPROVED") {
      throw new Error("Target member not found or not an approved community member.");
    }

    const isBlocked = await db.communityBlock.findFirst({
      where: {
        OR: [
          { blocker_id: userId, blocked_id: data.targetUserId },
          { blocker_id: data.targetUserId, blocked_id: userId },
        ],
      },
    });
    if (isBlocked) {
      throw new Error("Cannot follow a member when a block relationship exists.");
    }

    const existing = await db.communityFollow.findUnique({
      where: {
        follower_id_following_id: { follower_id: userId, following_id: data.targetUserId },
      },
    });

    if (existing) {
      await db.communityFollow.delete({ where: { id: existing.id } });
      return { success: true, isFollowing: false };
    } else {
      await db.communityFollow.create({
        data: { follower_id: userId, following_id: data.targetUserId },
      });
      return { success: true, isFollowing: true };
    }
  });

// 23. Block / Unblock Member
export const toggleBlockMember = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      targetUserId: z.string().uuid(),
      reason: z.string().max(200).optional(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("Invalid block request");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    if (userId === data.targetUserId) {
      throw new Error("You cannot block yourself.");
    }
    await requireApprovedMember(db, userId);

    const targetExists = await db.user.findUnique({
      where: { id: data.targetUserId },
      select: { id: true },
    });
    if (!targetExists) {
      throw new Error("Member not found.");
    }

    const existing = await db.communityBlock.findUnique({
      where: {
        blocker_id_blocked_id: { blocker_id: userId, blocked_id: data.targetUserId },
      },
    });

    if (existing) {
      await db.communityBlock.delete({ where: { id: existing.id } });
      return { success: true, isBlocked: false, message: "Member unblocked." };
    } else {
      await db.$transaction([
        db.communityBlock.create({
          data: {
            blocker_id: userId,
            blocked_id: data.targetUserId,
            reason: data.reason || null,
          },
        }),
        db.communityFollow.deleteMany({
          where: {
            OR: [
              { follower_id: userId, following_id: data.targetUserId },
              { follower_id: data.targetUserId, following_id: userId },
            ],
          },
        }),
      ]);
      return { success: true, isBlocked: true, message: "Member blocked." };
    }
  });

// 24. Report Content / Member
export const submitContentReport = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      targetType: z.enum(["POST", "COMMENT", "MESSAGE", "USER"]),
      targetId: z.string().uuid("Invalid target identifier"),
      reason: z.string().trim().min(3, "Please provide a reason for the report").max(100),
      details: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid report data");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    if (!(await checkRateLimit(userId, 5, 60000, "community_report"))) {
      throw new Error("Please wait before submitting additional reports.");
    }
    await requireApprovedMember(db, userId);

    if (data.targetType === "USER" && data.targetId === userId) {
      throw new Error("You cannot report your own account.");
    }

    const duplicatePending = await db.communityContentReport.findFirst({
      where: {
        reporter_id: userId,
        target_type: data.targetType,
        target_id: data.targetId,
        status: "PENDING",
      },
    });
    if (duplicatePending) {
      return {
        success: true,
        message: "You have already reported this content. Moderators are reviewing it.",
      };
    }

    await db.communityContentReport.create({
      data: {
        reporter_id: userId,
        target_type: data.targetType,
        target_id: data.targetId,
        reason: data.reason,
        details: data.details || null,
        status: "PENDING",
      },
    });

    return {
      success: true,
      message:
        "Report submitted to community moderators. Thank you for keeping Her Community safe.",
    };
  });

// 25. Moderator actions on posts (pin, delete)
export const moderatePostAction = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      postId: z.string().uuid(),
      action: z.enum(["PIN", "UNPIN", "HIDE", "REMOVE", "RESTORE", "DELETE"]),
      reason: z.string().trim().max(300).optional(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid moderation request");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    const auth = await getAuthUserWithCommunity(db, userId);

    const post = await db.communityPost.findUnique({ where: { id: data.postId } });
    if (!post) {
      throw new Error("Post not found.");
    }

    // Owner can delete their own post only if not suspended
    if (data.action === "DELETE" && post.user_id === userId) {
      if (auth.status === "SUSPENDED") {
        throw new Error("Your community access has been suspended.");
      }
      await db.communityPost.delete({ where: { id: data.postId } });
      return { success: true, action: "DELETED" };
    }

    // Otherwise requires moderator
    await requireModerator(db, userId);

    let resultAction = "NONE";
    if (data.action === "PIN") {
      await db.communityPost.update({
        where: { id: data.postId },
        data: { is_pinned: true, pinned_at: new Date(), pinned_by_id: userId },
      });
      resultAction = "PINNED";
    } else if (data.action === "UNPIN") {
      await db.communityPost.update({
        where: { id: data.postId },
        data: { is_pinned: false, pinned_at: null, pinned_by_id: null },
      });
      resultAction = "UNPINNED";
    } else if (data.action === "HIDE") {
      await db.communityPost.update({
        where: { id: data.postId },
        data: { status: "HIDDEN" },
      });
      resultAction = "HIDDEN";
    } else if (data.action === "REMOVE" || data.action === "DELETE") {
      await db.communityPost.update({
        where: { id: data.postId },
        data: { status: "REMOVED" },
      });
      resultAction = "REMOVED";
    } else if (data.action === "RESTORE") {
      await db.communityPost.update({
        where: { id: data.postId },
        data: { status: "PUBLISHED" },
      });
      resultAction = "RESTORED";
    }

    if (resultAction !== "NONE") {
      try {
        await db.adminAuditLog.create({
          data: {
            admin_user_id: userId,
            action: `COMMUNITY_POST_${resultAction}`,
            target_type: "CommunityPost",
            target_id: data.postId,
            details_json: { reason: data.reason || null, postAuthorId: post.user_id },
          },
        });
      } catch {
        // Audit write non-blocking fallback
      }
      return { success: true, action: resultAction };
    }

    return { success: false, action: "NONE" };
  });

// 26. Get Community Member Public Profile (Privacy Protected)
export const getCommunityMemberProfile = createServerFn({ method: "GET" })
  .validator((d: { targetUserId: string }) => d)
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireApprovedMember(db, userId);


    const targetUser = await db.user.findUnique({
      where: { id: data.targetUserId },
      select: {
        id: true,
        created_at: true,
        community_profile: {
          select: {
            display_name: true,
            avatar_url: true,
            bio: true,
            status: true,
            is_moderator: true,
            created_at: true,
          },
        },
      },
    });

    if (!targetUser) {
      throw new Error("Community member not found.");
    }

    // Use chosen community identity without exposing account legal name or photo
    const displayName = targetUser.community_profile?.display_name || "Community Member";

    const [postsCount, followersCount, followingCount, isFollowing, isBlocked] = await Promise.all([
      db.communityPost.count({
        where: {
          user_id: data.targetUserId,
          status: "PUBLISHED",
          group_id: null,
        },
      }),
      db.communityFollow.count({
        where: { following_id: data.targetUserId },
      }),
      db.communityFollow.count({
        where: { follower_id: data.targetUserId },
      }),
      db.communityFollow.findUnique({
        where: {
          follower_id_following_id: {
            follower_id: userId,
            following_id: data.targetUserId,
          },
        },
      }),
      db.communityBlock.findUnique({
        where: {
          blocker_id_blocked_id: {
            blocker_id: userId,
            blocked_id: data.targetUserId,
          },
        },
      }),
    ]);

    // Fetch user's public posts
    const publicPosts = await db.communityPost.findMany({
      where: {
        user_id: data.targetUserId,
        status: "PUBLISHED",
        group_id: null,
      },
      orderBy: { created_at: "desc" },
      take: 10,
      include: {
        reactions: { where: { user_id: userId } },
        bookmarks: { where: { user_id: userId } },
        attachments: true,
      },
    });

    const formattedPosts = await Promise.all(
      publicPosts.map(async (p: any) => ({
        id: p.id,
        title: p.title,
        content: p.content,
        postType: p.post_type,
        category: p.category,
        locationName: p.location_name,
        verificationStatus: p.verification_status,
        supportCount: p.support_count,
        commentCount: p.comment_count,
        hasSupported: p.reactions.length > 0,
        hasSaved: p.bookmarks.length > 0,
        attachments: await Promise.all(
          (p.attachments || []).map(async (att: any) => ({
            id: att.id,
            fileName: att.file_name,
            mimeType: att.mime_type,
            fileSize: att.file_size,
            altText: att.alt_text || "Community photo",
            url: await getAuthorizedMediaSignedUrl(att.storage_key, userId, p.id),
          })),
        ),
        editedAt: p.edited_at ? p.edited_at.toISOString() : null,
        createdAt: p.created_at.toISOString(),
      })),
    );

    return {
      success: true,
      profile: {
        id: targetUser.id,
        displayName,
        avatarUrl: targetUser.community_profile?.avatar_url || null,
        bio: targetUser.community_profile?.bio || null,
        isModerator: targetUser.community_profile?.is_moderator || false,
        memberSince: (
          targetUser.community_profile?.created_at || targetUser.created_at
        ).toISOString(),
        postsCount,
        followersCount,
        followingCount,
        isFollowing: Boolean(isFollowing),
        isBlocked: Boolean(isBlocked),
        isSelf: userId === data.targetUserId,
        posts: formattedPosts,
      },
    };
  });

// 27. List Community Content Reports (Moderator)
export const listCommunityContentReports = createServerFn({ method: "GET" })
  .validator((d: unknown) => {
    const payload = d && typeof d === "object" && "data" in d ? (d as any).data : d || {};
    return z
      .object({
        status: z.enum(["PENDING", "REVIEWED", "DISMISSED", "ACTION_TAKEN", "ALL"]).optional(),
      })
      .parse(payload);
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireModerator(db, userId);

    const statusFilter = data?.status || "PENDING";
    const reports = await db.communityContentReport.findMany({
      where: statusFilter === "ALL" ? {} : { status: statusFilter as any },
      orderBy: { created_at: "desc" },
      take: 50,
      include: {
        reporter: {
          select: {
            id: true,
            community_profile: { select: { display_name: true } },
          },
        },
      },
    });

    return {
      success: true,
      reports: reports.map((r: any) => ({
        id: r.id,
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        details: r.details,
        status: r.status,
        actionTaken: r.action_taken,
        reporterId: r.reporter_id,
        reporterName: r.reporter?.community_profile?.display_name || "Member",
        createdAt: r.created_at.toISOString(),
      })),
    };
  });

// 28. Resolve Community Content Report (Moderator)
export const resolveCommunityContentReport = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload = data && typeof data === "object" && "data" in data ? (data as any).data : data;
    const schema = z.object({
      reportId: z.string().uuid(),
      decision: z.enum([
        "DISMISS",
        "HIDE_POST",
        "REMOVE_POST",
        "RESTORE_POST",
        "REMOVE_COMMENT",
        "REMOVE_MESSAGE",
        "SUSPEND_USER",
      ]),
      notes: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid resolution payload");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    const { db } = await import("./db");
    const userId = await getAuthUserId();
    await requireModerator(db, userId);

    const report = await db.communityContentReport.findUnique({
      where: { id: data.reportId },
    });
    if (!report) {
      throw new Error("Report not found.");
    }

    if (data.decision === "HIDE_POST" && report.target_type === "POST") {
      await db.communityPost.update({
        where: { id: report.target_id },
        data: { status: "HIDDEN" },
      });
    } else if (data.decision === "REMOVE_POST" && report.target_type === "POST") {
      await db.communityPost.update({
        where: { id: report.target_id },
        data: { status: "REMOVED" },
      });
    } else if (data.decision === "RESTORE_POST" && report.target_type === "POST") {
      await db.communityPost.update({
        where: { id: report.target_id },
        data: { status: "PUBLISHED" },
      });
    } else if (data.decision === "REMOVE_COMMENT" && report.target_type === "COMMENT") {
      const comm = await db.communityPostComment.findUnique({
        where: { id: report.target_id },
      });
      if (comm && comm.status === "ACTIVE") {
        await db.$transaction([
          db.communityPostComment.update({
            where: { id: report.target_id },
            data: { status: "REMOVED" },
          }),
          db.communityPost.update({
            where: { id: comm.post_id },
            data: { comment_count: { decrement: 1 } },
          }),
        ]);
      }
    } else if (data.decision === "REMOVE_MESSAGE" && report.target_type === "MESSAGE") {
      await db.communityChatMessage.update({
        where: { id: report.target_id },
        data: { status: "REMOVED" },
      });
    } else if (data.decision === "SUSPEND_USER") {
      const targetUserId =
        report.target_type === "USER"
          ? report.target_id
          : report.target_type === "POST"
            ? (await db.communityPost.findUnique({ where: { id: report.target_id } }))?.user_id
            : report.target_type === "MESSAGE"
              ? (await db.communityChatMessage.findUnique({ where: { id: report.target_id } }))
                  ?.sender_id
              : (await db.communityPostComment.findUnique({ where: { id: report.target_id } }))
                  ?.user_id;

      if (targetUserId) {
        const existingProfile = await db.communityMemberProfile.findUnique({
          where: { user_id: targetUserId },
        });
        if (existingProfile) {
          await db.communityMemberProfile.update({
            where: { user_id: targetUserId },
            data: {
              status: "SUSPENDED",
              reviewed_by_id: userId,
              reviewed_at: new Date(),
              review_notes: data.notes || "Suspended due to safety report",
            },
          });
        }
      }
    }

    const updated = await db.communityContentReport.update({
      where: { id: data.reportId },
      data: {
        status: data.decision === "DISMISS" ? "DISMISSED" : "ACTION_TAKEN",
        reviewed_by_id: userId,
        action_taken: data.decision + (data.notes ? `: ${data.notes}` : ""),
      },
    });

    try {
      await db.adminAuditLog.create({
        data: {
          admin_user_id: userId,
          action: `COMMUNITY_REPORT_${data.decision}`,
          target_type: "CommunityContentReport",
          target_id: data.reportId,
          details_json: {
            targetType: report.target_type,
            targetId: report.target_id,
            notes: data.notes || null,
          },
        },
      });
    } catch {
      // Audit write non-blocking fallback
    }

    return {
      success: true,
      reportId: updated.id,
      status: updated.status,
      actionTaken: updated.action_taken,
    };
  });
