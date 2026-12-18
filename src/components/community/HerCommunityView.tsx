import { useState, useEffect } from "react";
import {
  MapPin,
  Bell,
  ChevronDown,
  Lock,
  Users,
  MessageSquare,
  Bookmark,
  ShieldCheck,
  CheckCircle2,
  Clock,
  AlertCircle,
  Menu,
  Shield,
  Layers,
  Sparkles,
  ArrowRight,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";
import {
  getHerCommunityHeaderData,
  getCommunityCircles,
  getLiveChatPreview,
} from "@/lib/her-community.server";
import { getSafetyNewsPreview } from "@/lib/safety-news.server";
import { CommunityGuidelinesModal } from "./CommunityGuidelinesModal";
import { CommunityMembershipModal } from "./CommunityMembershipModal";
import { CommunityModeratorModal } from "./CommunityModeratorModal";
import { CommunityPrivacyModal } from "./CommunityPrivacyModal";
import { CommunityBlockReportModal } from "./CommunityBlockReportModal";
import { CommunityPostComposer } from "./CommunityPostComposer";
import { CommunityFeedView } from "./CommunityFeedView";
import { CommunityChatRoomsView } from "./CommunityChatRoomsView";
import { CommunityGroupsView } from "./CommunityGroupsView";
import { CommunitySavedView } from "./CommunitySavedView";
import { CommunityCirclesCard } from "./CommunityCirclesCard";
import { CommunityLiveChatPreviewCard } from "./CommunityLiveChatPreviewCard";
import { SafetyNewsSidebarCard } from "./SafetyNewsSidebarCard";
import { CommunityPrivacySidebarCard } from "./CommunityPrivacySidebarCard";
import { CommunityView } from "../dashboard/CommunityView";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

interface HerCommunityViewProps {
  dbUser: any;
  onNavigateSafetyNews?: () => void;
  onToggleMobileMenu?: () => void;
}

export function HerCommunityView({
  dbUser,
  onNavigateSafetyNews,
  onToggleMobileMenu,
}: HerCommunityViewProps) {
  const [showSafetyReportsMap, setShowSafetyReportsMap] = useState(false);
  const [isMembershipLoading, setIsMembershipLoading] = useState(true);

  // Master Header & Membership state
  const [headerData, setHeaderData] = useState<{
    userId: string;
    displayName: string;
    profileImage: string | null;
    locationCity: string;
    unreadNotifications: number;
    membershipStatus: "NOT_APPLIED" | "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
    isModerator: boolean;
    pendingApplicationsCount: number;
    statement?: string | null;
    reviewNotes?: string | null;
    reviewedAt?: string | null;
    createdAt?: string | null;
  }>({
    userId: dbUser?.id || "",
    displayName: dbUser?.full_name?.split(" ")[0] || "Member",
    profileImage: dbUser?.profile_image || null,
    locationCity: dbUser?.address_city || "Kolkata",
    unreadNotifications: dbUser?.notifications?.filter((n: any) => !n.read).length || 0,
    membershipStatus: "NOT_APPLIED",
    isModerator: dbUser?.role === "ADMIN" || dbUser?.role === "MODERATOR",
    pendingApplicationsCount: 0,
    statement: null,
    reviewNotes: null,
  });

  const [activeTab, setActiveTab] = useState<"FEED" | "CHAT" | "GROUPS" | "SAVED">(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("view") === "join-requests") return "GROUPS";
      if (sp.get("circleId")) return "CHAT";
    }
    return "FEED";
  });
  const [initialGroupsSubTab] = useState<"MY" | "ALL" | "REQUESTS">(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("view") === "join-requests") return "REQUESTS";
    }
    return "MY";
  });
  const [initialGroupId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return new URLSearchParams(window.location.search).get("groupId");
    }
    return null;
  });
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  // Circles & Live chat data
  const [circles, setCircles] = useState<any[]>([]);
  const [circlesLoading, setCirclesLoading] = useState(true);
  const [circlesError, setCirclesError] = useState<string | null>(null);
  const [liveChatData, setLiveChatData] = useState<{ group: any; messages: any[] }>({
    group: null,
    messages: [],
  });
  const [liveChatLoading, setLiveChatLoading] = useState(true);

  // Safety news preview data
  const [newsPreview, setNewsPreview] = useState<any[]>([]);
  const [newsLoading, setNewsLoading] = useState(true);

  // Selected chat room for deep navigation
  const [selectedCircleId, setSelectedCircleId] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      return new URLSearchParams(window.location.search).get("circleId");
    }
    return null;
  });

  // Modals state
  const [guidelinesOpen, setGuidelinesOpen] = useState(false);
  const [membershipOpen, setMembershipOpen] = useState(false);
  const [moderatorOpen, setModeratorOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [blockReportOpen, setBlockReportOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    type: "POST" | "COMMENT" | "MESSAGE" | "USER";
    id: string;
    name: string;
  }>({ type: "USER", id: "", name: "" });

  // Load Header and Membership data first
  const loadHeader = async () => {
    try {
      const res = await getHerCommunityHeaderData();
      setHeaderData(res);
      return res;
    } catch (err: any) {
      console.warn("Could not fetch community header data:", err);
      return null;
    } finally {
      setIsMembershipLoading(false);
    }
  };

  // Load Circles (strictly gated by membership approval)
  const loadCircles = async () => {
    setCirclesLoading(true);
    setCirclesError(null);
    try {
      const res = await getCommunityCircles();
      if (res.success) {
        setCircles(res.circles);
        setCirclesError(null);
      }
    } catch (err: any) {
      console.warn("Could not load community circles:", err);
      setCirclesError(err?.message || "Couldn't load community circles");
      setCircles([]);
    } finally {
      setCirclesLoading(false);
    }
  };

  // Load Live Chat Preview (strictly gated by membership approval)
  const loadLiveChat = async () => {
    setLiveChatLoading(true);
    try {
      const res = await getLiveChatPreview();
      if (res.success) {
        setLiveChatData({ group: res.group, messages: res.messages });
      }
    } catch {
      setLiveChatData({ group: null, messages: [] });
    } finally {
      setLiveChatLoading(false);
    }
  };

  // Load News Preview (public news is always available)
  const loadNews = async () => {
    setNewsLoading(true);
    try {
      const res = await getSafetyNewsPreview();
      if (res.success) {
        setNewsPreview(res.articles);
      }
    } catch {
      setNewsPreview([]);
    } finally {
      setNewsLoading(false);
    }
  };

  // Sequence data loading: header/membership first, then protected queries if approved
  useEffect(() => {
    let isMounted = true;
    loadNews();

    loadHeader().then((res) => {
      if (!isMounted) return;
      const approved = res?.membershipStatus === "APPROVED";
      if (approved) {
        loadCircles();
        loadLiveChat();
      } else {
        setCircles([]);
        setLiveChatData({ group: null, messages: [] });
        setCirclesLoading(false);
        setLiveChatLoading(false);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [refreshTrigger]);

  const triggerRefresh = () => {
    setRefreshTrigger((prev) => prev + 1);
  };

  const handleOpenReportModal = (
    targetType: "POST" | "COMMENT" | "MESSAGE" | "USER",
    targetId: string,
    targetName: string,
  ) => {
    setReportTarget({ type: targetType, id: targetId, name: targetName });
    setBlockReportOpen(true);
  };

  const handleSelectCircleToChat = (circleId: string) => {
    setSelectedCircleId(circleId);
    setActiveTab("CHAT");
  };

  const isApproved = headerData.membershipStatus === "APPROVED";

  const initials = headerData.displayName
    ? headerData.displayName
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "ME";

  return (
    <div className="w-full space-y-6">
      {/* 1. Header matching reference image */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Title & Subtitle */}
        <div className="flex items-center gap-3">
          {onToggleMobileMenu && (
            <button
              onClick={onToggleMobileMenu}
              className="p-2 -ml-2 rounded-lg hover:bg-[#FAF1F6] md:hidden cursor-pointer"
              title="Open menu"
            >
              <Menu className="h-5 w-5 text-[#5C1D4A]" />
            </button>
          )}
          <div>
            <h1 className="font-serif text-3xl md:text-4xl font-bold text-[#4A1535] tracking-tight">
              Her Community
            </h1>
            <p className="text-xs md:text-sm text-[#7A4C6D] mt-1 font-sans">
              A private space to connect, share and support.
            </p>
          </div>
        </div>

        {/* Top Right Controls: Location, Notifications, User */}
        <div className="flex items-center gap-2.5 sm:gap-3 self-start md:self-auto">
          {/* Location Pill */}
          <div className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-[#F1D6E2] text-xs font-semibold text-[#4A1535] shadow-2xs">
            <MapPin className="h-3.5 w-3.5 text-[#5C1D4A]" />
            <span>{headerData.locationCity}</span>
          </div>

          {/* Unread Notifications Bell */}
          <div className="relative">
            <button
              onClick={() => {
                if (headerData.unreadNotifications > 0) {
                  toast.info(`You have ${headerData.unreadNotifications} unread notification(s).`);
                } else {
                  toast.info("No unread notifications.");
                }
              }}
              className="h-9 w-9 rounded-full bg-white border border-[#F1D6E2] text-[#5C1D4A] flex items-center justify-center hover:bg-[#FAF1F6] transition shadow-2xs cursor-pointer"
              title="Notifications"
            >
              <Bell className="h-4 w-4" />
            </button>
            {headerData.unreadNotifications > 0 && (
              <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
            )}
          </div>

          {/* User Profile Pill */}
          <div
            onClick={() => setPrivacyOpen(true)}
            className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-white border border-[#F1D6E2] shadow-2xs cursor-pointer hover:bg-[#FAF1F6] transition"
          >
            <div className="h-7 w-7 rounded-full overflow-hidden bg-[#FAF1F6] text-[#5C1D4A] font-bold text-xs flex items-center justify-center border border-[#EDCFDD]">
              {headerData.profileImage ? (
                <img
                  src={headerData.profileImage}
                  alt={headerData.displayName}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>{initials}</span>
              )}
            </div>
            <span className="text-xs font-semibold text-[#4A1535] max-w-[100px] truncate">
              {headerData.displayName}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#8B5B7D]" />
          </div>
        </div>
      </div>

      {/* 2. Women-Only Membership Announcement Banner matching reference image */}
      <div className="bg-[#FAF1F6] border border-[#EDCEE0] rounded-2xl md:rounded-3xl p-3 md:px-6 md:py-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2 md:gap-3 text-xs md:text-sm text-[#4A1535]">
          <div className="flex items-center gap-1.5 font-bold text-[#5C1D4A]">
            <Lock className="h-4 w-4" />
            <span>Women-only space</span>
          </div>
          <span className="text-[#8B5B7D] hidden sm:inline">|</span>
          <span className="text-xs text-[#7A4C6D]">
            {isMembershipLoading
              ? "Checking membership credentials..."
              : headerData.membershipStatus === "APPROVED"
                ? "Membership reviewed • Moderated conversations"
                : headerData.membershipStatus === "PENDING"
                  ? "Membership application pending moderator review"
                  : headerData.membershipStatus === "REJECTED"
                    ? "Application not approved • Re-apply available"
                    : headerData.membershipStatus === "SUSPENDED"
                      ? "Community access suspended"
                      : "Membership review required for circles & discussions"}
          </span>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {/* Moderator Access button if moderator */}
          {headerData.isModerator && (
            <button
              onClick={() => setModeratorOpen(true)}
              className="px-3 py-1.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Moderation ({headerData.pendingApplicationsCount})</span>
            </button>
          )}

          {/* Membership Apply / Status button if not approved */}
          {!isApproved && !isMembershipLoading && (
            <button
              onClick={() => setMembershipOpen(true)}
              className="px-3.5 py-1.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition shadow-2xs cursor-pointer"
            >
              {headerData.membershipStatus === "PENDING"
                ? "Review Status"
                : headerData.membershipStatus === "REJECTED"
                  ? "Re-apply"
                  : "Apply for Access"}
            </button>
          )}

          {/* Safety Reports Map View Toggle */}
          <button
            onClick={() => setShowSafetyReportsMap(!showSafetyReportsMap)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition shadow-2xs flex items-center gap-1.5 cursor-pointer ${
              showSafetyReportsMap
                ? "bg-[#5C1D4A] text-white"
                : "bg-white border border-[#EDCEE0] text-[#5C1D4A] hover:bg-white/80"
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>{showSafetyReportsMap ? "Back to Her Community" : "Safety Reports Map"}</span>
          </button>

          {/* Community Guidelines Button matching reference image */}
          <button
            onClick={() => setGuidelinesOpen(true)}
            className="px-4 py-1.5 rounded-full bg-white border border-[#EDCEE0] text-xs font-semibold text-[#5C1D4A] hover:bg-white/80 transition cursor-pointer shadow-2xs"
          >
            Community guidelines
          </button>
        </div>
      </div>

      {/* 3. Community Navigation Tabs matching reference image */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        <button
          onClick={() => setActiveTab("FEED")}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "FEED"
              ? "bg-[#5C1D4A] text-white shadow-xs"
              : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
          }`}
        >
          <Layers className="h-4 w-4" />
          <span>Community Feed</span>
        </button>

        <button
          onClick={() => {
            if (!isApproved) {
              setMembershipOpen(true);
              return;
            }
            setActiveTab("CHAT");
          }}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "CHAT"
              ? "bg-[#5C1D4A] text-white shadow-xs"
              : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
          }`}
        >
          <MessageSquare className="h-4 w-4" />
          <span>Chat Rooms</span>
        </button>

        <button
          onClick={() => {
            if (!isApproved) {
              setMembershipOpen(true);
              return;
            }
            setActiveTab("GROUPS");
          }}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "GROUPS"
              ? "bg-[#5C1D4A] text-white shadow-xs"
              : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
          }`}
        >
          <Users className="h-4 w-4" />
          <span>My Groups</span>
        </button>

        <button
          onClick={() => {
            if (!isApproved) {
              setMembershipOpen(true);
              return;
            }
            setActiveTab("SAVED");
          }}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "SAVED"
              ? "bg-[#5C1D4A] text-white shadow-xs"
              : "bg-white text-[#7A4C6D] border border-[#F1D6E2] hover:bg-[#FAF1F6]"
          }`}
        >
          <Bookmark className="h-4 w-4" />
          <span>Saved</span>
        </button>
      </div>

      {/* 4. Content Views */}
      {isMembershipLoading ? (
        /* Graceful Loading Skeleton */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-pulse">
          <div className="lg:col-span-3 space-y-6">
            <div className="h-48 bg-white rounded-3xl border border-[#F1D6E2] p-5" />
            <div className="h-48 bg-white rounded-3xl border border-[#F1D6E2] p-5" />
          </div>
          <div className="lg:col-span-6 space-y-5">
            <div className="h-32 bg-white rounded-3xl border border-[#F1D6E2] p-5" />
            <div className="h-64 bg-white rounded-3xl border border-[#F1D6E2] p-5" />
          </div>
          <div className="lg:col-span-3 space-y-6">
            <div className="h-64 bg-white rounded-3xl border border-[#F1D6E2] p-5" />
            <div className="h-36 bg-white rounded-3xl border border-[#F1D6E2] p-5" />
          </div>
        </div>
      ) : showSafetyReportsMap ? (
        <div className="bg-white rounded-3xl p-6 border border-[#F1D6E2] shadow-xs">
          <CommunityView dbUser={dbUser} />
        </div>
      ) : activeTab === "CHAT" && isApproved ? (
        <CommunityChatRoomsView
          circles={circles}
          selectedCircleId={selectedCircleId}
          onSelectCircle={(id) => setSelectedCircleId(id)}
          currentUser={{
            id: headerData.userId,
            displayName: headerData.displayName,
            profileImage: headerData.profileImage,
            isModerator: headerData.isModerator,
          }}
          onOpenReportModal={handleOpenReportModal}
          onRefreshCircles={loadCircles}
        />
      ) : activeTab === "GROUPS" && isApproved ? (
        <CommunityGroupsView
          circles={circles}
          loading={circlesLoading}
          onCircleUpdated={loadCircles}
          onOpenChat={handleSelectCircleToChat}
          isApproved={isApproved}
          initialSubTab={initialGroupsSubTab}
          initialFilterGroupId={initialGroupId}
        />
      ) : activeTab === "SAVED" && isApproved ? (
        <CommunitySavedView />
      ) : (
        /* Master 3-Column Content Layout matching reference image */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Your circles & Live chat (~28% on desktop: lg:col-span-3) */}
          <div className="lg:col-span-3 space-y-6">
            <CommunityCirclesCard
              circles={circles}
              loading={circlesLoading}
              error={circlesError}
              onRetry={loadCircles}
              onSelectCircle={handleSelectCircleToChat}
              onCircleUpdated={loadCircles}
              isApproved={isApproved}
              membershipStatus={headerData.membershipStatus}
              onRequestMembership={() => setMembershipOpen(true)}
            />

            <CommunityLiveChatPreviewCard
              group={liveChatData.group}
              messages={liveChatData.messages}
              loading={liveChatLoading}
              onOpenChat={(groupId) => {
                if (!isApproved) {
                  setMembershipOpen(true);
                  return;
                }
                if (groupId) setSelectedCircleId(groupId);
                setActiveTab("CHAT");
              }}
              isApproved={isApproved}
              membershipStatus={headerData.membershipStatus}
              onRequestMembership={() => setMembershipOpen(true)}
            />
          </div>

          {/* CENTER COLUMN: Feed / Status Card (~44% on desktop: lg:col-span-6) */}
          <div className="lg:col-span-6 space-y-5">
            {isApproved ? (
              /* Approved Member Experience: Full Post Composer & Community Feed */
              <>
                <CommunityPostComposer
                  currentUser={{
                    id: headerData.userId,
                    displayName: headerData.displayName,
                    profileImage: headerData.profileImage,
                  }}
                  circles={circles.map((c) => ({ id: c.id, name: c.name }))}
                  onPostCreated={triggerRefresh}
                  onRequestMembership={() => setMembershipOpen(true)}
                  isApproved={isApproved}
                />

                <CommunityFeedView
                  currentUser={{
                    id: headerData.userId,
                    displayName: headerData.displayName,
                    profileImage: headerData.profileImage,
                    isModerator: headerData.isModerator,
                  }}
                  onOpenGuidelines={() => setGuidelinesOpen(true)}
                  onOpenReportModal={handleOpenReportModal}
                  refreshTrigger={refreshTrigger}
                  isApproved={isApproved}
                />
              </>
            ) : headerData.membershipStatus === "PENDING" ? (
              /* Pending Review Experience */
              <div className="space-y-5">
                <div className="bg-white rounded-3xl p-6 md:p-8 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-full bg-[#FEF4E8] text-amber-600 flex items-center justify-center shrink-0">
                      <Clock className="h-6 w-6 animate-pulse" />
                    </div>
                    <div>
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold uppercase tracking-wider">
                        Pending Review
                      </span>
                      <h3 className="font-serif text-xl md:text-2xl font-bold text-[#4A1535] mt-1">
                        Application Under Moderator Review
                      </h3>
                    </div>
                  </div>

                  <p className="text-xs md:text-sm text-[#7A4C6D] leading-relaxed">
                    Thank you for applying to Her Community. Our female safety moderation team
                    reviews each application individually to maintain a trusted, safe environment
                    for women.
                  </p>

                  <div className="p-4 rounded-2xl bg-[#FAF1F6] border border-[#F1D6E2] text-xs space-y-2">
                    <div className="flex items-center justify-between text-[#8B5B7D]">
                      <span className="font-semibold text-[#4A1535]">Display Name:</span>
                      <span className="text-[#5C1D4A] font-semibold">{headerData.displayName}</span>
                    </div>
                    {headerData.statement && (
                      <div className="pt-1 border-t border-[#F1D6E2]/50">
                        <span className="font-semibold text-[#4A1535] block mb-0.5">
                          Submitted Statement:
                        </span>
                        <p className="text-[#7A4C6D] italic">"{headerData.statement}"</p>
                      </div>
                    )}
                    {headerData.createdAt && (
                      <div className="text-[11px] text-[#8B5B7D] pt-1">
                        Submitted{" "}
                        {formatDistanceToNow(new Date(headerData.createdAt), { addSuffix: true })}
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-[#8B5B7D] leading-relaxed">
                    You will receive an in-app notification once your application is reviewed.
                    Duplicate submissions are disabled while under review.
                  </p>
                </div>

                {/* Static Guidelines Guidance Card */}
                <div className="bg-white rounded-3xl p-5 md:p-6 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="h-8 w-8 rounded-full bg-[#FAF1F6] text-[#5C1D4A] flex items-center justify-center border border-[#F1D6E2]">
                        <ShieldCheck className="h-4 w-4" />
                      </div>
                      <span className="font-semibold text-xs text-[#4A1535]">
                        Community Guidelines
                      </span>
                    </div>

                    <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FAF1F6] text-[#5C1D4A] border border-[#EDCFDD] text-[11px] font-semibold">
                      <ShieldCheck className="h-3 w-3" />
                      <span>Guidelines</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h4 className="font-serif text-xl font-bold text-[#4A1535]">
                      You belong here.
                    </h4>
                    <p className="text-xs md:text-sm text-[#5A365F] leading-relaxed">
                      Be kind. Protect personal details. Report harmful content.
                    </p>
                  </div>

                  <div className="pt-1">
                    <button
                      onClick={() => setGuidelinesOpen(true)}
                      className="text-xs font-semibold text-[#5C1D4A] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>Read community guidelines</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : headerData.membershipStatus === "REJECTED" ? (
              /* Rejected Status Experience with Reapplication */
              <div className="space-y-5">
                <div className="bg-white rounded-3xl p-6 md:p-8 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-full bg-[#FAF1F6] text-[#5C1D4A] flex items-center justify-center shrink-0">
                      <Shield className="h-6 w-6" />
                    </div>
                    <div>
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold uppercase tracking-wider">
                        Update
                      </span>
                      <h3 className="font-serif text-xl md:text-2xl font-bold text-[#4A1535] mt-1">
                        Application Not Approved
                      </h3>
                    </div>
                  </div>

                  <p className="text-xs md:text-sm text-[#7A4C6D] leading-relaxed">
                    Thank you for your interest in Her Community. At this time, our safety
                    moderation team was unable to approve your application based on our community
                    eligibility policy.
                  </p>

                  {headerData.reviewNotes && (
                    <div className="p-3.5 rounded-2xl bg-[#FAF1F6] border border-[#F1D6E2] text-xs text-[#5C1D4A]">
                      <span className="font-semibold text-[#4A1535] block mb-0.5">
                        Moderator Feedback:
                      </span>
                      <p className="italic leading-relaxed">"{headerData.reviewNotes}"</p>
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      onClick={() => setMembershipOpen(true)}
                      className="px-6 py-2.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition shadow-xs flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span>Re-apply for Membership</span>
                    </button>
                  </div>
                </div>

                {/* Static Guidelines Guidance Card */}
                <div className="bg-white rounded-3xl p-5 md:p-6 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="h-8 w-8 rounded-full bg-[#FAF1F6] text-[#5C1D4A] flex items-center justify-center border border-[#F1D6E2]">
                        <ShieldCheck className="h-4 w-4" />
                      </div>
                      <span className="font-semibold text-xs text-[#4A1535]">
                        Community Guidelines
                      </span>
                    </div>

                    <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FAF1F6] text-[#5C1D4A] border border-[#EDCFDD] text-[11px] font-semibold">
                      <ShieldCheck className="h-3 w-3" />
                      <span>Guidelines</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h4 className="font-serif text-xl font-bold text-[#4A1535]">
                      You belong here.
                    </h4>
                    <p className="text-xs md:text-sm text-[#5A365F] leading-relaxed">
                      Be kind. Protect personal details. Report harmful content.
                    </p>
                  </div>

                  <div className="pt-1">
                    <button
                      onClick={() => setGuidelinesOpen(true)}
                      className="text-xs font-semibold text-[#5C1D4A] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>Read community guidelines</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : headerData.membershipStatus === "SUSPENDED" ? (
              /* Suspended Status Experience */
              <div className="bg-white rounded-3xl p-6 md:p-8 border border-red-200 shadow-[0_2px_8px_rgba(239,68,68,0.06)] space-y-4">
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                  <div>
                    <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-bold uppercase tracking-wider">
                      Restricted
                    </span>
                    <h3 className="font-serif text-xl md:text-2xl font-bold text-red-800 mt-1">
                      Community Access Suspended
                    </h3>
                  </div>
                </div>

                <p className="text-xs md:text-sm text-[#7A4C6D] leading-relaxed">
                  Your access to Her Community has been temporarily suspended following safety
                  reports or community policy violations.
                </p>

                {headerData.reviewNotes && (
                  <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800">
                    <span className="font-semibold block mb-0.5">Reason:</span>
                    <p>{headerData.reviewNotes}</p>
                  </div>
                )}

                <div className="pt-2">
                  <button
                    onClick={() => setGuidelinesOpen(true)}
                    className="px-5 py-2 rounded-full border border-[#F1D6E2] text-[#5C1D4A] text-xs font-semibold hover:bg-[#FAF1F6] transition cursor-pointer"
                  >
                    View Community Guidelines
                  </button>
                </div>
              </div>
            ) : (
              /* NOT_APPLIED Experience */
              <div className="space-y-5">
                <div className="bg-white rounded-3xl p-6 md:p-8 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] space-y-5">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-full bg-[#FAF1F6] text-[#5C1D4A] flex items-center justify-center shrink-0">
                      <Sparkles className="h-6 w-6" />
                    </div>
                    <div>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FAF1F6] text-[#5C1D4A] border border-[#EDCFDD] text-[10px] font-bold uppercase tracking-wider">
                        Private Peer Network
                      </span>
                      <h3 className="font-serif text-2xl md:text-3xl font-bold text-[#4A1535] mt-1">
                        Join Her Community
                      </h3>
                    </div>
                  </div>

                  <p className="text-xs md:text-sm text-[#7A4C6D] leading-relaxed">
                    Her Community is a verified, private space created for women to share transit
                    updates, discuss neighborhood safety, and coordinate safe journeys with trusted
                    peers.
                  </p>

                  {/* Highlights Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="p-3.5 rounded-2xl bg-[#FAF1F6]/70 border border-[#F1D6E2] space-y-1">
                      <div className="font-serif font-bold text-xs text-[#4A1535]">
                        🔒 Privacy First
                      </div>
                      <p className="text-[11px] text-[#7A4C6D] leading-snug">
                        Use a display name. Your real name, email, and phone stay private.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#FAF1F6]/70 border border-[#F1D6E2] space-y-1">
                      <div className="font-serif font-bold text-xs text-[#4A1535]">
                        🤝 Trusted Circles
                      </div>
                      <p className="text-[11px] text-[#7A4C6D] leading-snug">
                        Safe commute groups, college circles, and neighborhood watches.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#FAF1F6]/70 border border-[#F1D6E2] space-y-1">
                      <div className="font-serif font-bold text-xs text-[#4A1535]">
                        🛡️ Human Review
                      </div>
                      <p className="text-[11px] text-[#7A4C6D] leading-snug">
                        No invasive face biometric scans or government ID uploads.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      onClick={() => setMembershipOpen(true)}
                      className="px-6 py-2.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition shadow-xs flex items-center gap-2 cursor-pointer"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Apply for Access</span>
                    </button>
                    <button
                      onClick={() => setGuidelinesOpen(true)}
                      className="px-5 py-2.5 rounded-full border border-[#F1D6E2] text-[#7A4C6D] text-xs font-semibold hover:bg-[#FAF1F6] transition cursor-pointer"
                    >
                      Read Guidelines
                    </button>
                  </div>
                </div>

                {/* Static Guidelines Guidance Card */}
                <div className="bg-white rounded-3xl p-5 md:p-6 border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="h-8 w-8 rounded-full bg-[#FAF1F6] text-[#5C1D4A] flex items-center justify-center border border-[#F1D6E2]">
                        <ShieldCheck className="h-4 w-4" />
                      </div>
                      <span className="font-semibold text-xs text-[#4A1535]">
                        Community Guidelines
                      </span>
                    </div>

                    <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FAF1F6] text-[#5C1D4A] border border-[#EDCFDD] text-[11px] font-semibold">
                      <ShieldCheck className="h-3 w-3" />
                      <span>Guidelines</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h4 className="font-serif text-xl font-bold text-[#4A1535]">
                      You belong here.
                    </h4>
                    <p className="text-xs md:text-sm text-[#5A365F] leading-relaxed">
                      Be kind. Protect personal details. Report harmful content.
                    </p>
                  </div>

                  <div className="pt-1">
                    <button
                      onClick={() => setGuidelinesOpen(true)}
                      className="text-xs font-semibold text-[#5C1D4A] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>Read community guidelines</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Safety News & Privacy Card (~28% on desktop: lg:col-span-3) */}
          <div className="lg:col-span-3 space-y-6">
            <SafetyNewsSidebarCard
              articles={newsPreview}
              loading={newsLoading}
              onViewAll={() => {
                if (onNavigateSafetyNews) {
                  onNavigateSafetyNews();
                } else {
                  window.location.href = "/safety-news";
                }
              }}
            />

            <CommunityPrivacySidebarCard
              onOpenPrivacySettings={() => setPrivacyOpen(true)}
              onOpenReportOrBlock={() => {
                setReportTarget({ type: "USER", id: "", name: "" });
                setBlockReportOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* 5. Modals */}
      <CommunityGuidelinesModal isOpen={guidelinesOpen} onClose={() => setGuidelinesOpen(false)} />

      <CommunityMembershipModal
        isOpen={membershipOpen}
        onClose={() => setMembershipOpen(false)}
        currentStatus={headerData.membershipStatus}
        initialDisplayName={headerData.displayName}
        initialStatement={headerData.statement}
        initialReviewNotes={headerData.reviewNotes}
        onStatusUpdated={(newStatus, newName) => {
          setHeaderData((prev) => ({
            ...prev,
            membershipStatus: newStatus,
            displayName: newName,
          }));
          triggerRefresh();
        }}
      />

      {headerData.isModerator && (
        <CommunityModeratorModal
          isOpen={moderatorOpen}
          onClose={() => setModeratorOpen(false)}
          onApplicationReviewed={triggerRefresh}
        />
      )}

      <CommunityPrivacyModal
        isOpen={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        currentDisplayName={headerData.displayName}
        onUpdated={(newDisplayName) => {
          setHeaderData((prev) => ({ ...prev, displayName: newDisplayName }));
          triggerRefresh();
        }}
      />

      <CommunityBlockReportModal
        isOpen={blockReportOpen}
        onClose={() => setBlockReportOpen(false)}
        defaultTargetType={reportTarget.type}
        defaultTargetId={reportTarget.id}
        defaultTargetName={reportTarget.name}
      />
    </div>
  );
}
