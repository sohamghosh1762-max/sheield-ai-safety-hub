import React, { useState, useEffect, useCallback } from "react";
import {
  Users,
  MessageSquare,
  Flag,
  Shield,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Ban,
  Pin,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import {
  getCommunityAdminData,
  moderateCommunityMember,
  moderateCommunityPost,
  resolveContentReport,
} from "@/lib/admin-operations.server";
import { listGroupJoinRequests, reviewGroupJoinRequest } from "@/lib/group-join-requests.server";
import { hasAdminPermission } from "@/lib/admin-rbac";
import type { AdminSessionUser } from "@/lib/admin-types";
import {
  AdminEmptyState,
  AdminLoadingSkeleton,
  ConfirmActionDialog,
  StatusPill,
} from "./AdminUi";

interface AdminCommunityViewProps {
  currentAdmin: AdminSessionUser;
  globalSearch: string;
}

export const AdminCommunityView: React.FC<AdminCommunityViewProps> = ({
  currentAdmin,
  globalSearch,
}) => {
  const [subTab, setSubTab] = useState<
    "members" | "join-requests" | "posts" | "reports" | "groups" | "audits"
  >("members");
  const [data, setData] = useState<any>(null);
  const [joinRequests, setJoinRequests] = useState<any[]>([]);
  const [pendingJoinCount, setPendingJoinCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    tone: "danger" | "warning" | "plum";
    onConfirm: () => Promise<void>;
  } | null>(null);

  const canModerate = hasAdminPermission(
    currentAdmin.role,
    "community:moderate",
    currentAdmin.customPermissions,
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, reqRes] = await Promise.all([
        getCommunityAdminData(),
        listGroupJoinRequests({ data: { status: "ALL" } }).catch(() => ({
          requests: [],
          pendingCount: 0,
        })),
      ]);
      setData(res);
      setJoinRequests(reqRes.requests || []);
      setPendingJoinCount(reqRes.pendingCount || 0);
    } catch (err: any) {
      const msg = err.message || "Failed to load community moderation data.";
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleMemberAction = async (
    profileId: string,
    status: "APPROVED" | "REJECTED" | "SUSPENDED",
    isModerator?: boolean,
  ) => {
    setBusy(true);
    try {
      await moderateCommunityMember({ data: { profileId, status, isModerator } });
      toast.success(`Community member updated (${status}).`);
      await loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to update community member.");
    } finally {
      setBusy(false);
    }
  };

  const handlePostAction = async (
    postId: string,
    status: "PUBLISHED" | "PENDING_REVIEW" | "REMOVED",
    isPinned?: boolean,
  ) => {
    setBusy(true);
    try {
      await moderateCommunityPost({ data: { postId, status, isPinned } });
      toast.success("Community post moderation updated.");
      await loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to moderate post.");
    } finally {
      setBusy(false);
    }
  };

  const handleReportAction = async (
    reportId: string,
    status: "REVIEWED" | "DISMISSED" | "ACTION_TAKEN",
  ) => {
    setBusy(true);
    try {
      await resolveContentReport({
        data: {
          reportId,
          status,
          actionTaken:
            status === "ACTION_TAKEN"
              ? "Content removed by community moderator"
              : "Reviewed by administrator",
        },
      });
      toast.success(`Content report marked ${status}.`);
      await loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to resolve content report.");
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <AdminLoadingSkeleton rows={6} />;

  const q = globalSearch.trim().toLowerCase();

  return (
    <div className="space-y-5">
      {/* Privacy Policy Notice */}
      <div className="bg-white rounded-2xl border border-[#6D2E5B]/15 p-3.5 flex items-center gap-2.5 text-xs text-[#302139]">
        <Lock className="h-4 w-4 text-[#6D2E5B] shrink-0" />
        <span>
          <strong>Her Community Privacy Policy:</strong> Private group chat transcripts are not
          exposed in bulk administrative views. Moderation operates on reported content, membership
          applications, and public community posts.
        </span>
      </div>

      {/* Sub-navigation */}
      <div className="bg-white rounded-2xl border border-[#6D2E5B]/10 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "members", label: `Members (${data?.members?.length || 0})`, icon: Users },
            {
              id: "join-requests",
              label: `Join Requests (${pendingJoinCount})`,
              icon: Shield,
            },
            { id: "posts", label: `Posts (${data?.posts?.length || 0})`, icon: MessageSquare },
            {
              id: "reports",
              label: `Abuse Reports (${data?.contentReports?.length || 0})`,
              icon: Flag,
            },
            { id: "groups", label: `Circles (${data?.groups?.length || 0})`, icon: Shield },
            {
              id: "audits",
              label: `Blocks & Audits (${data?.membershipAudits?.length || 0})`,
              icon: Shield,
            },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as any)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                  subTab === t.id
                    ? "bg-[#6D2E5B] text-white"
                    : "bg-[#FFF9F6] border border-[#6D2E5B]/15 text-[#302139]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {t.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={loadData}
          className="px-3 py-1.5 rounded-xl border border-[#6D2E5B]/20 text-[#6D2E5B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {/* 1. Members */}
      {subTab === "members" && (
        <div className="bg-white rounded-2xl border border-[#6D2E5B]/10 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFF9F6] border-b border-[#6D2E5B]/10 text-[10px] uppercase text-muted-foreground font-bold">
                <tr>
                  <th className="p-4">Member</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Guidelines</th>
                  <th className="p-4">Moderator</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(data?.members || [])
                  .filter(
                    (m: any) =>
                      !q ||
                      m.display_name?.toLowerCase().includes(q) ||
                      m.user?.email?.toLowerCase().includes(q),
                  )
                  .map((m: any) => (
                    <tr key={m.id}>
                      <td className="p-4">
                        <div className="font-bold text-[#302139]">{m.display_name}</div>
                        <div className="text-[11px] text-muted-foreground">{m.user?.email}</div>
                      </td>
                      <td className="p-4">
                        <StatusPill
                          label={m.status}
                          tone={
                            m.status === "APPROVED"
                              ? "success"
                              : m.status === "SUSPENDED" || m.status === "REJECTED"
                                ? "danger"
                                : "warning"
                          }
                        />
                      </td>
                      <td className="p-4">{m.guidelines_accepted ? "Accepted" : "Pending"}</td>
                      <td className="p-4">
                        {m.is_moderator ? <StatusPill label="Moderator" tone="plum" /> : "Member"}
                      </td>
                      <td className="p-4 text-right">
                        {canModerate && (
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleMemberAction(m.id, "APPROVED")}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px] cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: `Suspend ${m.display_name}?`,
                                  description:
                                    "This member will lose access to Her Community posting, circles, and chat rooms.",
                                  confirmLabel: "Suspend Member",
                                  tone: "danger",
                                  onConfirm: () => handleMemberAction(m.id, "SUSPENDED"),
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[11px] cursor-pointer"
                            >
                              Suspend
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleMemberAction(m.id, m.status, !m.is_moderator)}
                              className="px-2.5 py-1 rounded-lg border border-[#6D2E5B]/20 text-[#6D2E5B] font-bold text-[11px] cursor-pointer"
                            >
                              {m.is_moderator ? "Remove Mod" : "Make Mod"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 1B. Group Join Requests */}
      {subTab === "join-requests" && (
        <div className="space-y-3">
          {joinRequests.length === 0 ? (
            <AdminEmptyState
              title="No Group Join Requests"
              description="No join requests have been submitted for administrator-managed groups."
              icon={Shield}
            />
          ) : (
            joinRequests.map((req) => (
              <div
                key={req.id}
                className="bg-white rounded-2xl border border-[#6D2E5B]/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  {req.requesterAvatar ? (
                    <img
                      src={req.requesterAvatar}
                      alt={req.requesterName}
                      className="h-10 w-10 rounded-full object-cover border border-[#6D2E5B]/20 shrink-0"
                    />
                  ) : (
                    <div className="h-10 w-10 rounded-full bg-[#FFF9F6] border border-[#6D2E5B]/20 text-[#6D2E5B] font-bold text-sm flex items-center justify-center shrink-0">
                      {req.requesterName?.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-[#302139]">{req.requesterName}</span>
                      <StatusPill label={req.groupName} tone="plum" />
                      <StatusPill
                        label={req.status}
                        tone={
                          req.status === "PENDING"
                            ? "warning"
                            : req.status === "APPROVED"
                              ? "success"
                              : "neutral"
                        }
                      />
                    </div>
                    {req.message && (
                      <p className="text-xs text-muted-foreground mt-1 italic">
                        &ldquo;{req.message}&rdquo;
                      </p>
                    )}
                    <div className="text-[11px] text-gray-500 mt-1">
                      Submitted {new Date(req.createdAt).toLocaleString()}
                    </div>
                  </div>
                </div>
                {canModerate && req.status === "PENDING" && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await reviewGroupJoinRequest({
                            data: { requestId: req.id, decision: "REJECTED" },
                          });
                          toast.success("Join request rejected.");
                          await loadData();
                        } catch (err: any) {
                          toast.error(err.message || "Failed to reject request.");
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await reviewGroupJoinRequest({
                            data: { requestId: req.id, decision: "APPROVED" },
                          });
                          toast.success("Join request approved.");
                          await loadData();
                        } catch (err: any) {
                          toast.error(err.message || "Failed to approve request.");
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-[#6D2E5B] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 2. Posts */}
      {subTab === "posts" && (
        <div className="space-y-3">
          {(data?.posts || []).length === 0 ? (
            <AdminEmptyState
              title="No Community Posts"
              description="No posts have been published in Her Community yet."
            />
          ) : (
            data.posts.map((p: any) => (
              <div
                key={p.id}
                className="bg-white rounded-2xl border border-[#6D2E5B]/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusPill label={p.post_type} tone="plum" />
                    <StatusPill
                      label={p.status}
                      tone={
                        p.status === "PUBLISHED"
                          ? "success"
                          : p.status === "REMOVED"
                            ? "danger"
                            : "warning"
                      }
                    />
                    {p.is_pinned && <StatusPill label="Pinned" tone="info" />}
                  </div>
                  <h4 className="font-bold text-sm text-[#302139] mt-1.5">
                    {p.title || "Untitled Post"}
                  </h4>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{p.content}</p>
                  <div className="text-[11px] text-gray-500 mt-1.5">
                    By {p.user?.full_name} • {p._count?.comments || 0} comments •{" "}
                    {p._count?.reactions || 0} reactions
                  </div>
                </div>
                {canModerate && (
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handlePostAction(p.id, p.status, !p.is_pinned)}
                      className="px-2.5 py-1.5 rounded-xl border border-gray-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pin className="h-3 w-3" /> {p.is_pinned ? "Unpin" : "Pin"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handlePostAction(p.id, "PUBLISHED")}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3 w-3" /> Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmState({
                          open: true,
                          title: "Remove Community Post?",
                          description:
                            "The post will be removed from public community feeds and logged in the audit trail.",
                          confirmLabel: "Remove Post",
                          tone: "danger",
                          onConfirm: () => handlePostAction(p.id, "REMOVED"),
                        })
                      }
                      className="px-2.5 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="h-3 w-3" /> Remove
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 3. Content Reports */}
      {subTab === "reports" && (
        <div className="space-y-3">
          {(data?.contentReports || []).length === 0 ? (
            <AdminEmptyState
              title="No Abuse or Content Reports"
              description="No community content has been flagged for review."
              icon={Flag}
            />
          ) : (
            data.contentReports.map((cr: any) => (
              <div
                key={cr.id}
                className="bg-white rounded-2xl border border-[#6D2E5B]/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <StatusPill label={cr.target_type} tone="plum" />
                    <StatusPill
                      label={cr.status}
                      tone={cr.status === "PENDING" ? "warning" : "success"}
                    />
                  </div>
                  <div className="font-bold text-sm text-[#302139] mt-1.5">{cr.reason}</div>
                  {cr.details && (
                    <p className="text-xs text-muted-foreground mt-0.5">{cr.details}</p>
                  )}
                  <div className="text-[11px] text-gray-500 mt-1">
                    Reported by {cr.reporter?.full_name} • Target ID: {cr.target_id}
                  </div>
                </div>
                {canModerate && cr.status === "PENDING" && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReportAction(cr.id, "DISMISSED")}
                      className="px-3 py-1.5 rounded-xl border border-gray-200 text-xs font-semibold cursor-pointer"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmState({
                          open: true,
                          title: "Remove Reported Content?",
                          description:
                            "This will mark the abuse report as Action Taken and remove the offending content.",
                          confirmLabel: "Remove Content",
                          tone: "danger",
                          onConfirm: () => handleReportAction(cr.id, "ACTION_TAKEN"),
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Ban className="h-3.5 w-3.5" /> Remove Content
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. Groups */}
      {subTab === "groups" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data?.groups || []).map((g: any) => (
            <div key={g.id} className="bg-white rounded-2xl border border-[#6D2E5B]/10 p-4">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-[#302139]">{g.name}</span>
                <StatusPill label={g.is_private ? "Private" : "Open"} tone="plum" />
              </div>
              <p className="text-xs text-muted-foreground mt-1">{g.description}</p>
              <div className="mt-3 text-[11px] text-gray-500">
                {g._count?.members || 0} members • {g._count?.posts || 0} posts •{" "}
                {g._count?.messages || 0} messages
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 5. Blocks & Audits */}
      {subTab === "audits" && (
        <div className="bg-white rounded-2xl border border-[#6D2E5B]/10 p-5 space-y-4">
          <h3 className="font-serif font-bold text-sm text-[#302139]">
            Membership Moderation History
          </h3>
          {(data?.membershipAudits || []).length === 0 ? (
            <p className="text-xs text-muted-foreground">No membership audits recorded.</p>
          ) : (
            <div className="divide-y divide-gray-100 text-xs">
              {data.membershipAudits.map((a: any) => (
                <div key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">{a.user?.full_name}</span>: {a.previous_status} →{" "}
                    <strong>{a.new_status}</strong>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    By {a.reviewer?.full_name} • {new Date(a.created_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {loadError && !data && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-rose-800">{loadError}</p>
          <button
            type="button"
            onClick={loadData}
            className="px-3 py-1.5 rounded-xl bg-white border border-rose-200 text-xs font-bold text-rose-800 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      <ConfirmActionDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ""}
        description={confirmState?.description || ""}
        confirmLabel={confirmState?.confirmLabel || "Confirm"}
        variant={confirmState?.tone === "danger" ? "danger" : "primary"}
        loading={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          await confirmState.onConfirm();
          setConfirmState(null);
        }}
      />
    </div>
  );
};
