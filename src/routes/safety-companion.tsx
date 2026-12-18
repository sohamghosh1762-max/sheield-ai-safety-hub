import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Compass,
  HeartHandshake,
  History,
  Info,
  Lock,
  Menu,
  MessageSquarePlus,
  Phone,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Siren,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth.server";
import {
  deleteSheiConversation,
  getSheiConversation,
  getSheiServiceStatus,
  listSheiConversations,
  sendSheiMessage,
  type SheiRiskLevel,
  type SheiSuggestedAction,
} from "@/lib/shei-companion.server";
import { triggerSosAlert } from "@/lib/emergency-sos.server";
import logoImg from "@/assets/logo.png";

export const Route = createFileRoute("/safety-companion")({
  beforeLoad: async () => {
    const res = await getCurrentUser();
    if (!res.user) {
      throw redirect({ to: "/login" });
    }
    return { authUser: res.user };
  },
  loader: async () => {
    const [serviceStatus, conversations] = await Promise.all([
      getSheiServiceStatus(),
      listSheiConversations(),
    ]);
    return { serviceStatus, conversations };
  },
  component: SafetyCompanionPage,
});

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  riskLevel?: SheiRiskLevel;
  suggestedActions?: SheiSuggestedAction[];
  createdAt: string;
  failed?: boolean;
}

interface ConversationSummary {
  id: string;
  title: string;
  riskLevel: SheiRiskLevel;
  updatedAt: string;
  messageCount: number;
  lastMessagePreview: string;
}

const SUGGESTED_PROMPTS = [
  {
    title: "I feel unsafe right now.",
    subtitle: "Get immediate grounding steps and discreet safety options",
    icon: ShieldAlert,
  },
  {
    title: "Someone is following me.",
    subtitle: "Step-by-step guidance to reach a crowded, well-lit place",
    icon: Siren,
  },
  {
    title: "I need help finding a safe route.",
    subtitle: "Plan a well-lit commute and open Safe Route Planner",
    icon: Compass,
  },
  {
    title: "I am experiencing harassment.",
    subtitle: "De-escalation, documentation, and helpline support",
    icon: HeartHandshake,
  },
  {
    title: "I need emergency assistance.",
    subtitle: "Quick access to 112, Silent SOS, and emergency contacts",
    icon: Phone,
  },
  {
    title: "I want to discuss something privately.",
    subtitle: "Confidential, judgment-free personal safety guidance",
    icon: Lock,
  },
];

const SAFETY_TIPS = [
  "Stay on well-lit main roads and near open shops or transit staff when walking alone.",
  "Share live trip details in Journey Guardian before late-evening commutes.",
  "If followed, enter a busy shop, café, or manned security desk—avoid heading straight home.",
  "Keep India Emergency 112 and your registered Emergency Contacts updated in your Profile.",
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function SafetyCompanionPage() {
  const navigate = useNavigate();
  const { authUser } = Route.useRouteContext() as { authUser: any };
  const loaderData = Route.useLoaderData() as {
    serviceStatus: {
      online: boolean;
      aiMode: "llm" | "safety_nlp";
      externalLlmConfigured: boolean;
      provider: string;
    };
    conversations: ConversationSummary[];
  };

  const [conversations, setConversations] = useState<ConversationSummary[]>(
    loaderData.conversations || [],
  );
  const [activeConversationId, setActiveConversationId] = useState<string | undefined>(undefined);
  const [activeTitle, setActiveTitle] = useState<string>("New Safety Conversation");
  const [riskLevel, setRiskLevel] = useState<SheiRiskLevel>("NORMAL");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isLoadingConv, setIsLoadingConv] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [showTipsModal, setShowTipsModal] = useState(false);
  const [sosConfirmOpen, setSosConfirmOpen] = useState(false);
  const [isTriggeringSos, setIsTriggeringSos] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  const refreshConversations = async () => {
    try {
      const list = await listSheiConversations();
      setConversations(list);
    } catch {
      // ignore transient sidebar refresh errors
    }
  };

  const startNewChat = () => {
    setActiveConversationId(undefined);
    setActiveTitle("New Safety Conversation");
    setRiskLevel("NORMAL");
    setMessages([]);
    setMobileSidebarOpen(false);
    textareaRef.current?.focus();
  };

  const openConversation = async (id: string) => {
    setIsLoadingConv(true);
    setMobileSidebarOpen(false);
    try {
      const conv = await getSheiConversation({ data: { conversationId: id } });
      setActiveConversationId(conv.id);
      setActiveTitle(conv.title);
      setRiskLevel(conv.riskLevel);
      setMessages(conv.messages);
    } catch (err: any) {
      toast.error(err?.message || "Failed to load conversation.");
    } finally {
      setIsLoadingConv(false);
    }
  };

  const handleDeleteConversation = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await deleteSheiConversation({ data: { conversationId: id } });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        startNewChat();
      }
      toast.success("Conversation deleted.");
    } catch (err: any) {
      toast.error(err?.message || "Could not delete conversation.");
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isSending) return;

    const tempId = `temp-${Date.now()}`;
    const optimisticUserMsg: ChatMessage = {
      id: tempId,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };

    if (!overrideText) setInput("");
    setMessages((prev) => [...prev, optimisticUserMsg]);
    setIsSending(true);

    try {
      const res = await sendSheiMessage({
        data: {
          message: text,
          conversationId: activeConversationId,
        },
      });

      setActiveConversationId(res.conversationId);
      setActiveTitle(res.title);
      setRiskLevel(res.riskLevel);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        res.userMessage,
        res.assistantMessage,
      ]);
      refreshConversations();
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, failed: true } : m)),
      );
      toast.error(err?.message || "Failed to send message. You can retry.");
    } finally {
      setIsSending(false);
    }
  };

  const handleRetry = (failedMsg: ChatMessage) => {
    setMessages((prev) => prev.filter((m) => m.id !== failedMsg.id));
    handleSend(failedMsg.content);
  };

  const handleAuthorizedSilentSos = async () => {
    setIsTriggeringSos(true);
    try {
      let lat: number | undefined;
      let lng: number | undefined;
      let locationAddress = "Triggered from SHEI Safety Companion";

      if (typeof navigator !== "undefined" && navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3000 });
          });
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
          locationAddress = `Active GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
        } catch {
          // Proceed without GPS if unavailable
        }
      }

      const res: any = await triggerSosAlert({
        data: {
          triggerType: "SILENT",
          latitude: lat,
          longitude: lng,
          locationAddress,
        },
      });
      setSosConfirmOpen(false);
      if (res?.deliverySummary?.deliveredCount > 0) {
        toast.success(
          `Silent SOS dispatched (${res.deliverySummary.deliveredCount} push notification(s) accepted by FCM).`,
        );
      } else {
        toast.info(
          "Silent SOS incident recorded. Ensure emergency contacts have registered FCM devices in SOS Emergency.",
        );
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to trigger Silent SOS. Call 112 if in danger.");
    } finally {
      setIsTriggeringSos(false);
    }
  };

  const renderQuickActionChip = (action: SheiSuggestedAction) => {
    switch (action) {
      case "CALL_112":
        return (
          <a
            key={action}
            href="tel:112"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition shadow-sm"
          >
            <Phone className="h-3.5 w-3.5" />
            Call 112
          </a>
        );
      case "SILENT_SOS":
        return (
          <button
            key={action}
            type="button"
            onClick={() => setSosConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#54204E] text-white hover:bg-[#3f163b] transition shadow-sm cursor-pointer"
          >
            <Siren className="h-3.5 w-3.5" />
            Silent SOS
          </button>
        );
      case "SAFE_ROUTE":
        return (
          <button
            key={action}
            type="button"
            onClick={() =>
              navigate({ to: "/dashboard", search: { tab: "Safety Intelligence" } as any })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#F7E6EC] text-[#54204E] border border-[#6D2E5B]/15 hover:bg-[#efd4de] transition cursor-pointer"
          >
            <Compass className="h-3.5 w-3.5" />
            Safe Route
          </button>
        );
      case "EMERGENCY_CONTACTS":
        return (
          <button
            key={action}
            type="button"
            onClick={() => navigate({ to: "/profile" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-[#54204E] border border-[#6D2E5B]/20 hover:bg-[#FFF5F2] transition cursor-pointer"
          >
            <Users className="h-3.5 w-3.5" />
            Emergency Contacts
          </button>
        );
      case "SAFETY_TIPS":
        return (
          <button
            key={action}
            type="button"
            onClick={() => setShowTipsModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-[#6D2E5B] border border-[#6D2E5B]/15 hover:bg-[#FFF5F2] transition cursor-pointer"
          >
            <Info className="h-3.5 w-3.5" />
            Safety Tips
          </button>
        );
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-5 bg-white/95 border-r border-[#6D2E5B]/10">
      <div className="space-y-5 overflow-y-auto pr-1">
        {/* Brand */}
        <div className="flex items-center justify-between">
          <Link to="/dashboard" className="flex items-center gap-2.5">
            <img src={logoImg} alt="SHEield AI" className="h-9 w-9 object-contain" />
            <div>
              <div className="font-display text-lg font-bold text-[#54204E] leading-tight">
                SHEI <span className="text-[#C97A72]">Companion</span>
              </div>
              <div className="text-[11px] text-[#6D2E5B]/70 font-medium">SHEield AI Safety</div>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden p-1.5 rounded-lg hover:bg-gray-100 text-[#54204E]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* New Chat */}
        <button
          type="button"
          onClick={startNewChat}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-gradient-to-r from-[#54204E] to-[#7B356C] text-white text-sm font-semibold shadow-sm hover:opacity-95 transition cursor-pointer"
        >
          <MessageSquarePlus className="h-4 w-4" />
          New Chat
        </button>

        {/* Recent Conversations */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6D2E5B]/60 px-1">
            <History className="h-3.5 w-3.5" />
            Recent Conversations
          </div>
          {conversations.length === 0 ? (
            <p className="text-xs text-[#6D2E5B]/60 px-2 py-2">
              No saved conversations yet. Start a chat anytime.
            </p>
          ) : (
            <div className="space-y-1 max-h-52 overflow-y-auto">
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  onClick={() => openConversation(conv.id)}
                  className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer transition ${
                    activeConversationId === conv.id
                      ? "bg-[#F7E6EC] text-[#54204E] font-semibold"
                      : "hover:bg-[#FFF5F2] text-[#4A2545]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{conv.title}</div>
                    <div className="text-[10px] text-[#6D2E5B]/60">
                      {conv.messageCount} msgs • {formatTime(conv.updatedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete conversation"
                    onClick={(e) => handleDeleteConversation(conv.id, e)}
                    className="opacity-60 group-hover:opacity-100 p-1 rounded-lg hover:bg-red-50 hover:text-red-600 transition cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Safety Tools */}
        <div className="space-y-1.5 pt-2 border-t border-[#6D2E5B]/10">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#6D2E5B]/60 px-1 mb-1">
            Safety Tools
          </div>
          <button
            type="button"
            onClick={() =>
              navigate({ to: "/dashboard", search: { tab: "Safety Intelligence" } as any })
            }
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#54204E] hover:bg-[#FFF5F2] transition cursor-pointer"
          >
            <Compass className="h-4 w-4 text-[#C97A72]" />
            Safe Route Planner
          </button>
          <button
            type="button"
            onClick={() => setSosConfirmOpen(true)}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-700 bg-red-50/70 hover:bg-red-100/80 transition cursor-pointer"
          >
            <Siren className="h-4 w-4" />
            Silent SOS
          </button>
          <button
            type="button"
            onClick={() => navigate({ to: "/profile" })}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#54204E] hover:bg-[#FFF5F2] transition cursor-pointer"
          >
            <Users className="h-4 w-4 text-[#6D2E5B]" />
            Emergency Contacts
          </button>
          <a
            href="tel:112"
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#54204E] hover:bg-[#FFF5F2] transition"
          >
            <Phone className="h-4 w-4 text-emerald-700" />
            Emergency Services (112)
          </a>
          <button
            type="button"
            onClick={() => setShowTipsModal(true)}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#54204E] hover:bg-[#FFF5F2] transition cursor-pointer"
          >
            <Shield className="h-4 w-4 text-[#C97A72]" />
            Safety Tips
          </button>
        </div>
      </div>

      {/* Footer */}
      <div className="pt-4 border-t border-[#6D2E5B]/10 space-y-2">
        <Link
          to="/dashboard"
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-[#6D2E5B]/15 text-xs font-semibold text-[#54204E] hover:bg-[#FFF5F2] transition"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Dashboard
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-[#FFF9F6] text-[#3B1737] overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden md:block w-72 shrink-0 h-full">{sidebarContent}</aside>

      {/* Mobile Sidebar Drawer */}
      <AnimatePresence>
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.4 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileSidebarOpen(false)}
              className="fixed inset-0 bg-black"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", bounce: 0.15, duration: 0.35 }}
              className="relative w-72 max-w-[85vw] h-full z-10 shadow-2xl"
            >
              {sidebarContent}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top Header */}
        <header className="px-4 md:px-7 py-3.5 bg-white/80 backdrop-blur-md border-b border-[#6D2E5B]/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-2 -ml-1 rounded-xl hover:bg-[#F7E6EC] text-[#54204E]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-[#54204E] to-[#C97A72] text-white flex items-center justify-center shadow-sm shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-serif text-base md:text-lg font-bold text-[#54204E] truncate">
                  SHEI – Your AI Safety Companion
                </h1>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Online • {loaderData.serviceStatus.provider}
                </span>
              </div>
              <p className="text-xs text-[#6D2E5B]/70 truncate">{activeTitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={startNewChat}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#F7E6EC] text-[#54204E] hover:bg-[#efd4de] transition cursor-pointer"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New Chat
            </button>
            {activeConversationId && (
              <button
                type="button"
                onClick={() => handleDeleteConversation(activeConversationId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 transition cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )}
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-[#6D2E5B]/15 bg-white text-[#54204E] hover:bg-[#FFF5F2] transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Dashboard</span>
            </Link>
          </div>
        </header>

        {/* Priority Emergency Banner */}
        {(riskLevel === "EMERGENCY" || riskLevel === "ELEVATED") && (
          <div
            className={`px-4 md:px-7 py-3 border-b flex flex-wrap items-center justify-between gap-3 ${
              riskLevel === "EMERGENCY"
                ? "bg-red-50 border-red-200 text-red-900"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            <div className="flex items-center gap-2 text-xs md:text-sm font-semibold">
              <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" />
              <span>
                {riskLevel === "EMERGENCY"
                  ? "Priority Safety Mode: If you are in immediate danger, call 112 or authorize Silent SOS."
                  : "Elevated Safety Concern: Quick safety actions are ready below."}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {renderQuickActionChip("CALL_112")}
              {renderQuickActionChip("SILENT_SOS")}
              {renderQuickActionChip("SAFE_ROUTE")}
            </div>
          </div>
        )}

        {/* Messages / Welcome Screen */}
        <div className="flex-1 overflow-y-auto px-4 md:px-8 py-6">
          <div className="max-w-3xl mx-auto space-y-5">
            {isLoadingConv ? (
              <div className="py-16 text-center text-sm text-[#6D2E5B]/70">
                Loading conversation...
              </div>
            ) : messages.length === 0 ? (
              <div className="space-y-6 py-4">
                <div className="rounded-3xl bg-white border border-[#6D2E5B]/10 shadow-sm p-6 md:p-8 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F7E6EC] text-[#54204E] text-xs font-bold uppercase tracking-wider">
                    <Sparkles className="h-3.5 w-3.5 text-[#C97A72]" />
                    AI Safety Companion
                  </div>
                  <div className="space-y-3 text-sm md:text-base text-[#3B1737] leading-relaxed">
                    <p className="font-semibold text-[#54204E] text-lg">
                      Hello{authUser?.full_name ? `, ${authUser.full_name.split(/\s+/)[0]}` : ""}!
                      I&apos;m SHEI, your personal safety companion.
                    </p>
                    <p>
                      You can talk to me about anything concerning your safety, suspicious
                      situations, travel concerns or difficult experiences. I&apos;m here to
                      listen, guide and help you find the next safe step.
                    </p>
                    <p className="font-medium text-[#54204E]">What&apos;s troubling you today?</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {SUGGESTED_PROMPTS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.title}
                        type="button"
                        onClick={() => handleSend(item.title)}
                        className="text-left p-4 rounded-2xl bg-white border border-[#6D2E5B]/10 hover:border-[#C97A72] hover:bg-[#FFFDFC] shadow-sm transition group cursor-pointer"
                      >
                        <div className="flex items-start gap-3">
                          <div className="p-2 rounded-xl bg-[#F7E6EC] text-[#54204E] group-hover:bg-[#54204E] group-hover:text-white transition shrink-0">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-[#54204E]">{item.title}</div>
                            <div className="text-xs text-[#6D2E5B]/70 mt-0.5">{item.subtitle}</div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  {msg.role === "assistant" && (
                    <div className="h-8 w-8 rounded-2xl bg-gradient-to-br from-[#54204E] to-[#C97A72] text-white flex items-center justify-center shrink-0 mt-1 shadow-sm">
                      <Sparkles className="h-4 w-4" />
                    </div>
                  )}
                  <div
                    className={`max-w-[85%] md:max-w-[78%] space-y-2 ${
                      msg.role === "user" ? "items-end flex flex-col" : ""
                    }`}
                  >
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-sm ${
                        msg.role === "user"
                          ? "bg-[#54204E] text-white rounded-br-md"
                          : "bg-white border border-[#6D2E5B]/10 text-[#3B1737] rounded-bl-md"
                      }`}
                    >
                      {msg.content}
                    </div>

                    {msg.role === "assistant" &&
                      Array.isArray(msg.suggestedActions) &&
                      msg.suggestedActions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {msg.suggestedActions.map((act) => renderQuickActionChip(act))}
                        </div>
                      )}

                    <div className="flex items-center gap-2 text-[10px] text-[#6D2E5B]/60 px-1">
                      <span>{formatTime(msg.createdAt)}</span>
                      {msg.failed && (
                        <button
                          type="button"
                          onClick={() => handleRetry(msg)}
                          className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}

            {isSending && (
              <div className="flex gap-3 justify-start">
                <div className="h-8 w-8 rounded-2xl bg-gradient-to-br from-[#54204E] to-[#C97A72] text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="rounded-2xl rounded-bl-md bg-white border border-[#6D2E5B]/10 px-4 py-3 text-xs text-[#6D2E5B]/80 flex items-center gap-2 shadow-sm">
                  <span className="h-2 w-2 rounded-full bg-[#C97A72] animate-bounce" />
                  <span className="h-2 w-2 rounded-full bg-[#C97A72] animate-bounce [animation-delay:150ms]" />
                  <span className="h-2 w-2 rounded-full bg-[#C97A72] animate-bounce [animation-delay:300ms]" />
                  <span className="ml-1 font-medium">SHEI is thinking...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Input Bar */}
        <div className="px-4 md:px-8 py-4 bg-white/90 border-t border-[#6D2E5B]/10">
          <div className="max-w-3xl mx-auto space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="flex items-end gap-2 bg-[#FFF9F6] border border-[#6D2E5B]/15 rounded-2xl p-2 focus-within:border-[#54204E] transition"
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Tell SHEI what's happening or ask for safety guidance... (Enter to send)"
                className="flex-1 bg-transparent resize-none px-2.5 py-2 text-sm text-[#3B1737] placeholder:text-[#6D2E5B]/50 focus:outline-none max-h-36"
              />
              <button
                type="submit"
                disabled={!input.trim() || isSending}
                className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#54204E] to-[#C97A72] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 hover:opacity-95 transition cursor-pointer shrink-0"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
            <div className="flex items-center justify-between text-[11px] text-[#6D2E5B]/60 px-1">
              <span>
                SHEI is a safety assistant, not a replacement for emergency services. In immediate
                danger, dial <strong>112</strong>.
              </span>
              <span className="hidden sm:inline">Shift+Enter for new line</span>
            </div>
          </div>
        </div>
      </div>

      {/* Silent SOS Authorization Modal */}
      {sosConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#6D2E5B]/15 shadow-xl">
            <div className="flex items-center gap-3 text-red-700">
              <Siren className="h-6 w-6" />
              <h2 className="font-serif text-lg font-bold">Authorize Silent SOS?</h2>
            </div>
            <p className="text-sm text-[#4A2545]">
              This will create an active SOS alert and send push notifications to your registered
              emergency contact devices. Nothing is sent until you confirm.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSosConfirmOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-gray-200 hover:bg-gray-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isTriggeringSos}
                onClick={handleAuthorizedSilentSos}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {isTriggeringSos ? "Sending SOS..." : "Confirm Silent SOS"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safety Tips Modal */}
      {showTipsModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#6D2E5B]/15 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-lg font-bold text-[#54204E]">
                Personal Safety Tips
              </h2>
              <button
                type="button"
                onClick={() => setShowTipsModal(false)}
                className="p-1.5 rounded-lg hover:bg-gray-100"
              >
                <X className="h-4 w-4 text-[#54204E]" />
              </button>
            </div>
            <ul className="space-y-2.5 text-sm text-[#4A2545] list-disc pl-5">
              {SAFETY_TIPS.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
