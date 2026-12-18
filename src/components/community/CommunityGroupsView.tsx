import { useState, useEffect, useCallback } from "react";
import {
  Users,
  Plus,
  X,
  Lock,
  Clock,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { createCommunityCircle, toggleCircleMembership } from "@/lib/her-community.server";
import {
  requestToJoinGroup,
  cancelGroupJoinRequest,
  listGroupJoinRequests,
  reviewGroupJoinRequest,
} from "@/lib/group-join-requests.server";
import { GroupJoinRequestModal } from "./GroupJoinRequestModal";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

interface CircleItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl?: string | null;
  isDemoGroup?: boolean;
  memberCount: number;
  isMember: boolean;
  isCreator?: boolean;
  canManageRequests?: boolean;
  joinRequestStatus?: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | null;
  pendingRequestId?: string | null;
  pendingRequestsCount?: number;
  unreadCount: number;
}

interface CommunityGroupsViewProps {
  circles: CircleItem[];
  loading: boolean;
  onCircleUpdated: () => void;
  onOpenChat: (circleId: string) => void;
  isApproved: boolean;
  initialSubTab?: "MY" | "ALL" | "REQUESTS";
  initialFilterGroupId?: string | null;
}

export function CommunityGroupsView({
  circles,
  loading,
  onCircleUpdated,
  onOpenChat,
  isApproved,
  initialSubTab = "MY",
  initialFilterGroupId = null,
}: CommunityGroupsViewProps) {
  const [filter, setFilter] = useState<"MY" | "ALL" | "REQUESTS">(initialSubTab);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Join Request Modal state
  const [requestTargetGroup, setRequestTargetGroup] = useState<CircleItem | null>(null);
  const [requestSubmitting, setRequestSubmitting] = useState(false);

  // Join Requests Management state (for group creators / admins)
  const [joinRequests, setJoinRequests] = useState<any[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const canManageAnyGroup = circles.some((c) => c.canManageRequests);
  const totalPendingRequests = circles.reduce((sum, c) => sum + (c.pendingRequestsCount || 0), 0);

  const displayedCircles = filter === "MY" ? circles.filter((c) => c.isMember) : circles;

  const loadJoinRequests = useCallback(async () => {
    if (!canManageAnyGroup) return;
    setRequestsLoading(true);
    try {
      const res = await listGroupJoinRequests({
        data: {
          groupId: initialFilterGroupId || undefined,
          status: "ALL",
        },
      });
      if (res.success) {
        setJoinRequests(res.requests || []);
      }
    } catch (err: any) {
      toast.error(err.message || "Could not load join requests.");
    } finally {
      setRequestsLoading(false);
    }
  }, [canManageAnyGroup, initialFilterGroupId]);

  useEffect(() => {
    if (filter === "REQUESTS") {
      void loadJoinRequests();
    }
  }, [filter, loadJoinRequests]);

  const handleLeaveCircle = async (circle: CircleItem) => {
    if (!confirm(`Leave "${circle.name}"? You will need approval again to rejoin.`)) return;
    try {
      const res = await toggleCircleMembership({ data: { groupId: circle.id } });
      if (res.success) {
        toast.success(`Left "${circle.name}".`);
        onCircleUpdated();
      }
    } catch (err: any) {
      toast.error(err.message || "Could not leave circle.");
    }
  };

  const handleSendJoinRequest = async (groupId: string, message: string) => {
    setRequestSubmitting(true);
    try {
      const res = await requestToJoinGroup({ data: { groupId, message } });
      if (res.success) {
        toast.success("Join request sent! Awaiting creator/administrator approval.");
        setRequestTargetGroup(null);
        onCircleUpdated();
      }
    } catch (err: any) {
      toast.error(err.message || "Could not send join request.");
    } finally {
      setRequestSubmitting(false);
    }
  };

  const handleCancelJoinRequest = async (circle: CircleItem) => {
    if (!circle.pendingRequestId) return;
    if (!confirm(`Cancel your pending request to join "${circle.name}"?`)) return;
    try {
      const res = await cancelGroupJoinRequest({
        data: { requestId: circle.pendingRequestId },
      });
      if (res.success) {
        toast.success("Join request cancelled.");
        onCircleUpdated();
      }
    } catch (err: any) {
      toast.error(err.message || "Could not cancel request.");
      onCircleUpdated();
    }
  };

  const handleReviewRequest = async (requestId: string, decision: "APPROVED" | "REJECTED") => {
    setReviewingId(requestId);
    try {
      const res = await reviewGroupJoinRequest({ data: { requestId, decision } });
      if (res.success) {
        toast.success(
          decision === "APPROVED"
            ? "Request approved and member added to group."
            : "Join request rejected.",
        );
        await loadJoinRequests();
        onCircleUpdated();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to process join request.");
      await loadJoinRequests();
      onCircleUpdated();
    } finally {
      setReviewingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim().length < 3) {
      toast.error("Group name must be at least 3 characters.");
      return;
    }
    if (!description.trim() || description.trim().length < 10) {
      toast.error("Please provide a description of at least 10 characters.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await createCommunityCircle({
        data: { name: name.trim(), description: description.trim() },
      });
      if (res.success) {
        toast.success(`Circle "${name}" created! You are automatically the group admin.`);
        setName("");
        setDescription("");
        setIsCreateOpen(false);
        onCircleUpdated();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to create circle.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Filter & Create Actions */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setFilter("MY")}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
              filter === "MY"
                ? "bg-[#5C1D4A] text-white shadow-xs"
                : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
            }`}
          >
            My Circles ({circles.filter((c) => c.isMember).length})
          </button>
          <button
            onClick={() => setFilter("ALL")}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
              filter === "ALL"
                ? "bg-[#5C1D4A] text-white shadow-xs"
                : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
            }`}
          >
            Explore All Circles ({circles.length})
          </button>
          {canManageAnyGroup && (
            <button
              onClick={() => setFilter("REQUESTS")}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                filter === "REQUESTS"
                  ? "bg-[#5C1D4A] text-white shadow-xs"
                  : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Join Requests ({totalPendingRequests})</span>
            </button>
          )}
        </div>

        {isApproved && (
          <button
            onClick={() => setIsCreateOpen(!isCreateOpen)}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white border border-[#F1D6E2] text-xs font-semibold text-[#5C1D4A] hover:bg-[#FAF1F6] shadow-2xs cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create circle</span>
          </button>
        )}
      </div>

      {/* Inline Create Form */}
      {isCreateOpen && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-3xl p-5 border border-[#F1D6E2] shadow-xs space-y-3 text-xs animate-fadeIn"
        >
          <div className="flex items-center justify-between font-serif font-bold text-sm text-[#4A1535]">
            <span>Start a New Women&apos;s Circle</span>
            <button
              type="button"
              onClick={() => setIsCreateOpen(false)}
              className="text-[#8B5B7D] hover:text-[#4A1535] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Circle name (e.g. South Kolkata Commuters / Student Safety Circle)"
            className="w-full px-3.5 py-2 rounded-xl border border-[#F1D6E2] text-xs text-[#4A1535] focus:outline-none focus:border-[#5C1D4A]"
            required
          />
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the objective and guidelines of this circle..."
            rows={2}
            className="w-full px-3.5 py-2 rounded-xl border border-[#F1D6E2] text-xs text-[#4A1535] focus:outline-none focus:border-[#5C1D4A]"
            required
          />
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsCreateOpen(false)}
              className="px-4 py-1.5 rounded-full text-[#7A4C6D] hover:bg-[#FAF1F6] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-1.5 rounded-full bg-[#5C1D4A] text-white font-semibold hover:bg-[#4A1535] transition disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? "Creating..." : "Create Circle"}
            </button>
          </div>
        </form>
      )}

      {/* Join Requests Management Section */}
      {filter === "REQUESTS" ? (
        <div className="bg-white rounded-3xl p-5 border border-[#F1D6E2] shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#F5E5EF] pb-3">
            <div>
              <h4 className="font-serif font-bold text-base text-[#4A1535]">
                Join Requests ({joinRequests.filter((r) => r.status === "PENDING").length} pending)
              </h4>
              <p className="text-[11px] text-[#8B5B7D]">
                Approve or reject membership requests for groups you created or administer
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadJoinRequests()}
              className="p-2 rounded-full border border-[#F1D6E2] text-[#5C1D4A] hover:bg-[#FAF1F6] cursor-pointer"
              title="Refresh requests"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${requestsLoading ? "animate-spin" : ""}`} />
            </button>
          </div>

          {requestsLoading ? (
            <p className="text-xs text-[#8B5B7D] py-8 text-center">Loading join requests...</p>
          ) : joinRequests.length === 0 ? (
            <p className="text-xs text-[#8B5B7D] py-8 text-center">
              No join requests found for your managed groups.
            </p>
          ) : (
            <div className="space-y-3">
              {joinRequests.map((req) => (
                <div
                  key={req.id}
                  className="rounded-2xl border border-[#F1D6E2] bg-[#FFF9F6]/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {req.requesterAvatar ? (
                      <img
                        src={req.requesterAvatar}
                        alt={req.requesterName}
                        className="h-10 w-10 rounded-full object-cover border border-[#EDCFDD] shrink-0"
                      />
                    ) : (
                      <div className="h-10 w-10 rounded-full bg-[#FAF1F6] border border-[#EDCFDD] text-[#5C1D4A] font-bold text-sm flex items-center justify-center shrink-0">
                        {req.requesterName?.charAt(0).toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-xs text-[#4A1535]">
                          {req.requesterName}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-[#F1D6E2] text-[#5C1D4A]">
                          {req.groupName}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                            req.status === "PENDING"
                              ? "bg-amber-50 text-amber-800 border border-amber-200"
                              : req.status === "APPROVED"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : "bg-gray-100 text-gray-600 border border-gray-200"
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      {req.message && (
                        <p className="text-xs text-[#5A365F] mt-1 italic">
                          &ldquo;{req.message}&rdquo;
                        </p>
                      )}
                      <span className="text-[10px] text-[#8B5B7D] block mt-1">
                        Submitted{" "}
                        {formatDistanceToNow(new Date(req.createdAt), { addSuffix: true })}
                      </span>
                    </div>
                  </div>

                  {req.status === "PENDING" && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={reviewingId === req.id}
                        onClick={() => void handleReviewRequest(req.id, "REJECTED")}
                        className="px-3.5 py-1.5 rounded-full border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </button>
                      <button
                        type="button"
                        disabled={reviewingId === req.id}
                        onClick={() => void handleReviewRequest(req.id, "APPROVED")}
                        className="px-4 py-1.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : loading ? (
        <div className="bg-white rounded-3xl p-12 text-center text-xs text-[#8B5B7D] border border-[#F1D6E2]">
          Loading circles...
        </div>
      ) : displayedCircles.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center text-xs text-[#8B5B7D] border border-[#F1D6E2] space-y-2">
          <div className="h-12 w-12 mx-auto rounded-full bg-[#FAF1F6] flex items-center justify-center text-[#5C1D4A]">
            <Users className="h-6 w-6" />
          </div>
          <h4 className="font-serif text-lg font-bold text-[#4A1535]">
            {filter === "MY" ? "You haven't joined any circles yet." : "No circles available."}
          </h4>
          <p className="text-[11px] max-w-sm mx-auto">
            {filter === "MY"
              ? "Explore circles to request access and connect with local women, commuters, and university peers."
              : "Be the first to create a circle for your neighborhood or daily route."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {displayedCircles.map((circle) => {
            const initial = circle.name.charAt(0).toUpperCase();
            const isPending = !circle.isMember && circle.joinRequestStatus === "PENDING";

            return (
              <div
                key={circle.id}
                className="bg-white rounded-3xl p-5 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] flex flex-col justify-between space-y-3.5 hover:border-[#5C1D4A]/30 transition"
              >
                <div className="flex items-start gap-3.5">
                  <div className="h-12 w-12 rounded-2xl overflow-hidden bg-[#FAF1F6] text-[#5C1D4A] font-serif font-bold text-lg flex items-center justify-center shrink-0 border border-[#EDCFDD]">
                    {circle.imageUrl ? (
                      <img
                        src={circle.imageUrl}
                        alt={circle.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>{initial}</span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h4 className="font-serif font-bold text-sm md:text-base text-[#4A1535]">
                        {circle.name}
                      </h4>
                      {circle.isMember ? (
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Joined
                        </span>
                      ) : isPending ? (
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                          <Clock className="h-2.5 w-2.5" /> Request Pending
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#FAF1F6] text-[#8B5B7D] border border-[#EDCFDD] inline-flex items-center gap-1">
                          <Lock className="h-2.5 w-2.5" /> Not Joined
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-[#8B5B7D] block">
                      {circle.memberCount} member{circle.memberCount === 1 ? "" : "s"}
                      {circle.isDemoGroup ? " • Demo Group" : ""}
                    </span>
                    <p className="text-xs text-[#5A365F] mt-1 line-clamp-2 leading-relaxed">
                      {circle.description}
                    </p>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="pt-2 border-t border-[#F5E5EF] flex items-center justify-between gap-2 flex-wrap">
                  {circle.isMember ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleLeaveCircle(circle)}
                        className="px-4 py-1.5 rounded-full text-xs font-semibold bg-[#FAF1F6] text-[#5C1D4A] hover:bg-red-50 hover:text-red-600 border border-[#EDCFDD] transition cursor-pointer"
                      >
                        Leave Circle
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChat(circle.id)}
                        className="px-4 py-1.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition cursor-pointer"
                      >
                        Open Chat
                      </button>
                    </>
                  ) : isPending ? (
                    <>
                      <span className="text-[11px] font-semibold text-amber-800">
                        REQUEST PENDING
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCancelJoinRequest(circle)}
                        className="px-4 py-1.5 rounded-full border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 transition cursor-pointer"
                      >
                        Cancel Request
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setRequestTargetGroup(circle)}
                        className="px-4 py-1.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition cursor-pointer"
                      >
                        Request to Join
                      </button>
                      {circle.joinRequestStatus === "REJECTED" && (
                        <span className="text-[10px] text-rose-700 font-medium">
                          Previous request not approved
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <GroupJoinRequestModal
        group={requestTargetGroup}
        submitting={requestSubmitting}
        onClose={() => setRequestTargetGroup(null)}
        onSubmit={handleSendJoinRequest}
      />
    </div>
  );
}
