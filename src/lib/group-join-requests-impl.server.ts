import { isAdminPortalRole } from "./admin-rbac.ts";

export type GroupJoinDecision = "APPROVED" | "REJECTED";

const joinRateLimitMap = new Map<string, number[]>();
function checkJoinRateLimit(userId: string, limit = 10, windowMs = 60000): boolean {
  const now = Date.now();
  const timestamps = (joinRateLimitMap.get(userId) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= limit) return false;
  timestamps.push(now);
  joinRateLimitMap.set(userId, timestamps);
  return true;
}

export function isSampleUserAccount(user: { id?: string; email?: string | null } | null): boolean {
  if (!user) return true;
  if (user.id && (user.id.startsWith("demo-") || user.id.startsWith("sample-"))) return true;
  if (user.email && user.email.toLowerCase().endsWith("@example.com")) return true;
  return false;
}

export function isDemoGroupRecord(group: { slug?: string | null; name?: string | null }): boolean {
  return group.slug === "campus-safety-circle" || group.name === "Campus Safety Circle";
}

export async function resolveAuthorizedGroupReviewers(
  db: any,
  group: {
    id: string;
    created_by_id: string;
    creator?: { id: string; role: string; email?: string | null; is_suspended?: boolean } | null;
    members?: Array<{ user_id: string; role: string }>;
  },
): Promise<{ reviewerIds: string[]; isAdminCreatedGroup: boolean }> {
  let creator = group.creator;
  if (!creator) {
    creator = await db.user.findUnique({
      where: { id: group.created_by_id },
      select: { id: true, role: true, email: true, is_suspended: true },
    });
  }

  const isAdminCreatedGroup = Boolean(creator && isAdminPortalRole(creator.role));
  const reviewerSet = new Set<string>();

  if (creator && !creator.is_suspended) {
    reviewerSet.add(creator.id);
  }

  const groupAdmins = Array.isArray(group.members)
    ? group.members
    : await db.communityGroupMember.findMany({
        where: { group_id: group.id, role: { in: ["ADMIN", "MODERATOR"] } },
        select: { user_id: true, role: true },
      });

  for (const m of groupAdmins) {
    if (m.role === "ADMIN" || m.role === "MODERATOR") {
      reviewerSet.add(m.user_id);
    }
  }

  // Case B/C: If the group was created by an administrator, platform/community admins can review
  if (isAdminCreatedGroup) {
    const platformAdmins = await db.user.findMany({
      where: {
        is_suspended: false,
        OR: [
          {
            role: {
              in: ["SUPER_ADMIN", "ADMIN", "SYSTEM_ADMIN", "COMMUNITY_MODERATOR", "MODERATOR"],
            },
          },
          { community_profile: { is_moderator: true, status: "APPROVED" } },
        ],
      },
      select: { id: true, email: true },
    });
    for (const adm of platformAdmins) {
      if (!isSampleUserAccount(adm)) {
        reviewerSet.add(adm.id);
      }
    }
  }

  return {
    reviewerIds: Array.from(reviewerSet),
    isAdminCreatedGroup,
  };
}

export async function canUserReviewGroup(
  db: any,
  userId: string,
  groupId: string,
): Promise<boolean> {
  const group = await db.communityGroup.findUnique({
    where: { id: groupId },
    include: {
      creator: { select: { id: true, role: true, email: true, is_suspended: true } },
      members: {
        where: { role: { in: ["ADMIN", "MODERATOR"] } },
        select: { user_id: true, role: true },
      },
    },
  });
  if (!group) return false;
  const { reviewerIds } = await resolveAuthorizedGroupReviewers(db, group);
  return reviewerIds.includes(userId);
}

export async function executeRequestToJoinGroup(
  db: any,
  requesterId: string,
  input: { groupId: string; message?: string },
) {
  if (!checkJoinRateLimit(requesterId, 10, 60000)) {
    throw new Error("Rate limit exceeded. Please wait before sending another join request.");
  }

  const requester = await db.user.findUnique({
    where: { id: requesterId },
    select: {
      id: true,
      full_name: true,
      email: true,
      role: true,
      is_suspended: true,
      community_profile: { select: { status: true, display_name: true } },
    },
  });

  if (!requester || requester.is_suspended) {
    throw new Error("Unauthorized: Active user account required.");
  }
  if (requester.community_profile?.status !== "APPROVED" && !isAdminPortalRole(requester.role)) {
    throw new Error("Approved Her Community membership is required to join groups.");
  }

  const group = await db.communityGroup.findUnique({
    where: { id: input.groupId },
    include: {
      creator: { select: { id: true, role: true, email: true, is_suspended: true } },
      members: {
        where: { role: { in: ["ADMIN", "MODERATOR"] } },
        select: { user_id: true, role: true },
      },
    },
  });
  if (!group) {
    throw new Error("Community group not found.");
  }

  const existingMember = await db.communityGroupMember.findUnique({
    where: { group_id_user_id: { group_id: group.id, user_id: requesterId } },
  });
  if (existingMember) {
    throw new Error("You are already a member of this group.");
  }

  const existingPending = await db.groupJoinRequest.findFirst({
    where: { group_id: group.id, requester_id: requesterId, status: "PENDING" },
  });
  if (existingPending) {
    throw new Error("You already have a pending join request for this group.");
  }

  const cleanMessage = input.message?.trim() ? input.message.trim().slice(0, 400) : null;

  const created = await db.groupJoinRequest.create({
    data: {
      group_id: group.id,
      requester_id: requesterId,
      message: cleanMessage,
      status: "PENDING",
    },
  });

  // Notify authorized creator/admins (excluding requester and sample accounts)
  const requesterName =
    requester.community_profile?.display_name || requester.full_name || "A community member";
  const { reviewerIds, isAdminCreatedGroup } = await resolveAuthorizedGroupReviewers(db, group);
  const recipientIds = reviewerIds.filter((id) => id !== requesterId);

  if (recipientIds.length > 0 && !isDemoGroupRecord(group)) {
    const recipients = await db.user.findMany({
      where: { id: { in: recipientIds } },
      select: { id: true, email: true },
    });
    const validRecipients = recipients.filter((r: any) => !isSampleUserAccount(r));

    if (validRecipients.length > 0) {
      await db.notification.createMany({
        data: validRecipients.map((r: any) => ({
          user_id: r.id,
          title: "New Group Join Request",
          message: `${requesterName} has requested to join ${group.name}. Review their request.`,
          action_label: "Review Request",
          action_url: isAdminCreatedGroup
            ? `/admin?section=community`
            : `/dashboard?tab=Community&view=join-requests&groupId=${group.id}`,
          metadata_json: {
            type: "GROUP_JOIN_REQUEST",
            requestId: created.id,
            groupId: group.id,
          },
        })),
      });
    }
  }

  return {
    success: true,
    request: {
      id: created.id,
      groupId: created.group_id,
      status: created.status,
      message: created.message,
      createdAt: created.created_at.toISOString(),
    },
  };
}

export async function executeCancelGroupJoinRequest(
  db: any,
  userId: string,
  input: { requestId: string },
) {
  const existing = await db.groupJoinRequest.findUnique({
    where: { id: input.requestId },
  });

  if (!existing) {
    throw new Error("Join request not found.");
  }
  if (existing.requester_id !== userId) {
    throw new Error("Forbidden: You can only cancel your own join requests.");
  }

  const updated = await db.groupJoinRequest.updateMany({
    where: {
      id: input.requestId,
      requester_id: userId,
      status: "PENDING",
    },
    data: {
      status: "CANCELLED",
    },
  });

  if (updated.count === 0) {
    const latest = await db.groupJoinRequest.findUnique({ where: { id: input.requestId } });
    throw new Error(
      `Request cannot be cancelled because its status is already ${latest?.status || "FINALIZED"}.`,
    );
  }

  return { success: true, status: "CANCELLED" as const };
}

export async function executeListGroupJoinRequests(
  db: any,
  userId: string,
  filters?: {
    groupId?: string;
    status?: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "ALL";
  },
) {
  const caller = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      is_suspended: true,
      community_profile: { select: { is_moderator: true, status: true } },
    },
  });
  if (!caller || caller.is_suspended) {
    throw new Error("Unauthorized");
  }

  const isPlatformOrCommunityAdmin =
    isAdminPortalRole(caller.role) ||
    (caller.community_profile?.status === "APPROVED" && caller.community_profile?.is_moderator);

  let authorizedGroupIds: string[] = [];

  if (filters?.groupId) {
    const allowed = await canUserReviewGroup(db, userId, filters.groupId);
    if (!allowed) {
      throw new Error("Forbidden: You do not have permission to view requests for this group.");
    }
    authorizedGroupIds = [filters.groupId];
  } else {
    const candidateGroups = await db.communityGroup.findMany({
      include: {
        creator: { select: { id: true, role: true } },
        members: {
          where: { user_id: userId, role: { in: ["ADMIN", "MODERATOR"] } },
          select: { user_id: true, role: true },
        },
      },
    });

    authorizedGroupIds = candidateGroups
      .filter((g: any) => {
        if (g.created_by_id === userId) return true;
        if (g.members.length > 0) return true;
        if (isPlatformOrCommunityAdmin && isAdminPortalRole(g.creator?.role)) return true;
        return false;
      })
      .map((g: any) => g.id);
  }

  if (authorizedGroupIds.length === 0) {
    return { success: true, requests: [], pendingCount: 0 };
  }

  const where: any = {
    group_id: { in: authorizedGroupIds },
  };
  if (filters?.status && filters.status !== "ALL") {
    where.status = filters.status;
  }

  const [requests, pendingCount] = await Promise.all([
    db.groupJoinRequest.findMany({
      where,
      orderBy: { created_at: "desc" },
      take: 100,
      include: {
        group: { select: { id: true, name: true, slug: true, created_by_id: true } },
        requester: {
          select: {
            id: true,
            full_name: true,
            profile_image: true,
            community_profile: { select: { display_name: true, avatar_url: true } },
          },
        },
        reviewed_by: {
          select: { id: true, full_name: true },
        },
      },
    }),
    db.groupJoinRequest.count({
      where: { group_id: { in: authorizedGroupIds }, status: "PENDING" },
    }),
  ]);

  return {
    success: true,
    pendingCount,
    requests: requests.map((r: any) => ({
      id: r.id,
      groupId: r.group.id,
      groupName: r.group.name,
      groupSlug: r.group.slug,
      isDemoGroup: isDemoGroupRecord(r.group),
      requesterId: r.requester.id,
      requesterName:
        r.requester.community_profile?.display_name || r.requester.full_name || "Member",
      requesterAvatar:
        r.requester.community_profile?.avatar_url || r.requester.profile_image || null,
      message: r.message,
      status: r.status,
      reviewNotes: r.review_notes,
      reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
      reviewedByName: r.reviewed_by?.full_name || null,
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function executeReviewGroupJoinRequest(
  db: any,
  reviewerId: string,
  input: { requestId: string; decision: GroupJoinDecision; notes?: string },
) {
  const existing = await db.groupJoinRequest.findUnique({
    where: { id: input.requestId },
    include: {
      group: { select: { id: true, name: true, slug: true, created_by_id: true } },
      requester: { select: { id: true, email: true, full_name: true } },
    },
  });

  if (!existing) {
    throw new Error("Join request not found.");
  }

  const allowed = await canUserReviewGroup(db, reviewerId, existing.group_id);
  if (!allowed) {
    throw new Error("Forbidden: You are not authorized to review join requests for this group.");
  }

  const reviewer = await db.user.findUnique({
    where: { id: reviewerId },
    select: { id: true, role: true },
  });

  const now = new Date();
  const cleanNotes = input.notes?.trim() ? input.notes.trim().slice(0, 400) : null;

  await db.$transaction(async (tx: any) => {
    const updated = await tx.groupJoinRequest.updateMany({
      where: {
        id: input.requestId,
        status: "PENDING",
      },
      data: {
        status: input.decision,
        reviewed_by_id: reviewerId,
        reviewed_at: now,
        review_notes: cleanNotes,
      },
    });

    if (updated.count !== 1) {
      throw new Error("This join request has already been processed by another administrator.");
    }

    if (input.decision === "APPROVED") {
      await tx.communityGroupMember.upsert({
        where: {
          group_id_user_id: {
            group_id: existing.group_id,
            user_id: existing.requester_id,
          },
        },
        create: {
          group_id: existing.group_id,
          user_id: existing.requester_id,
          role: "MEMBER",
        },
        update: {},
      });
    }
  });

  // Notify requester after transactional commit (excluding sample accounts)
  if (!isSampleUserAccount(existing.requester) && !isDemoGroupRecord(existing.group)) {
    if (input.decision === "APPROVED") {
      await db.notification.create({
        data: {
          user_id: existing.requester_id,
          title: "Group Request Approved",
          message: `Your request to join ${existing.group.name} has been approved. You can now access the group.`,
          action_label: "Open Group",
          action_url: `/dashboard?tab=Community&circleId=${existing.group.id}`,
          metadata_json: {
            type: "GROUP_JOIN_APPROVED",
            groupId: existing.group.id,
            requestId: existing.id,
          },
        },
      });
    } else {
      await db.notification.create({
        data: {
          user_id: existing.requester_id,
          title: "Group Request Update",
          message: `Your request to join ${existing.group.name} was not approved.`,
          metadata_json: {
            type: "GROUP_JOIN_REJECTED",
            groupId: existing.group.id,
            requestId: existing.id,
          },
        },
      });
    }
  }

  // Record audit log if reviewed by an admin portal role
  if (reviewer && isAdminPortalRole(reviewer.role)) {
    await db.adminAuditLog
      .create({
        data: {
          admin_user_id: reviewerId,
          actor_role: reviewer.role,
          action: `GROUP_JOIN_${input.decision}`,
          target_type: "GROUP_JOIN_REQUEST",
          target_id: existing.id,
          details_json: {
            groupId: existing.group_id,
            groupName: existing.group.name,
            requesterId: existing.requester_id,
            notes: cleanNotes,
          },
        },
      })
      .catch(() => null);
  }

  return {
    success: true,
    status: input.decision,
    groupId: existing.group_id,
  };
}
