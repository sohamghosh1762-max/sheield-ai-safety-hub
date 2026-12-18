import { useState, useEffect, useRef } from "react";
import {
  MessageSquare,
  Send,
  Users,
  RefreshCw,
  MoreVertical,
  Flag,
  UserX,
  AlertCircle,
  ArrowLeft,
  Lock,
} from "lucide-react";
import {
  getGroupChatMessages,
  sendGroupChatMessage,
  toggleBlockMember,
} from "@/lib/her-community.server";
import { requestToJoinGroup, cancelGroupJoinRequest } from "@/lib/group-join-requests.server";
import { GroupJoinRequestModal } from "./GroupJoinRequestModal";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

interface ChatCircle {
  id: string;
  name: string;
  slug: string;
  description: string;
  isDemoGroup?: boolean;
  memberCount: number;
  isMember: boolean;
  joinRequestStatus?: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | null;
  pendingRequestId?: string | null;
  unreadCount: number;
}

interface CommunityChatRoomsViewProps {
  circles: ChatCircle[];
  selectedCircleId?: string | null;
  onSelectCircle: (id: string) => void;
  currentUser: {
    id: string;
    displayName: string;
    profileImage?: string | null;
    isModerator?: boolean;
  };
  onOpenReportModal: (targetType: "MESSAGE" | "USER", targetId: string, targetName: string) => void;
  onRefreshCircles: () => void;
}

export function CommunityChatRoomsView({
  circles,
  selectedCircleId,
  onSelectCircle,
  currentUser,
  onOpenReportModal,
  onRefreshCircles,
}: CommunityChatRoomsViewProps) {
  const joinedCircles = circles.filter((c) => c.isMember);
  const activeCircleId = selectedCircleId || joinedCircles[0]?.id || circles[0]?.id;
  const activeCircle = circles.find((c) => c.id === activeCircleId);

  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [inputMessage, setInputMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [openMsgMenuId, setOpenMsgMenuId] = useState<string | null>(null);
  const [requestModalGroup, setRequestModalGroup] = useState<ChatCircle | null>(null);
  const [requestSubmitting, setRequestSubmitting] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isFetchingRef = useRef(false);
  const consecutiveErrorsRef = useRef(0);

  const fetchMessages = async (showLoading = false) => {
    if (!activeCircleId || !activeCircle?.isMember || isFetchingRef.current) return;
    if (showLoading) setLoading(true);
    isFetchingRef.current = true;

    try {
      const res = await getGroupChatMessages({ data: { groupId: activeCircleId } });
      if (res.success) {
        setMessages(res.messages);
        consecutiveErrorsRef.current = 0;
      }
    } catch (err: any) {
      consecutiveErrorsRef.current++;
      if (showLoading) {
        toast.error(err.message || "Failed to load chat messages.");
      }
    } finally {
      isFetchingRef.current = false;
      if (showLoading) setLoading(false);
    }
  };

  // Initial load
  useEffect(() => {
    if (activeCircleId && activeCircle?.isMember) {
      fetchMessages(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCircleId]);

  // Authenticated polling while room is open with visibility guard and backoff
  useEffect(() => {
    if (!activeCircleId || !activeCircle?.isMember) return;
    let timer: NodeJS.Timeout | null = null;
    let isCancelled = false;

    const scheduleNextPoll = () => {
      if (isCancelled) return;
      const errorCount = consecutiveErrorsRef.current;
      const delay =
        errorCount > 0 ? Math.min(30000, 4000 * Math.pow(2, Math.min(errorCount, 3))) : 4000;
      timer = setTimeout(async () => {
        if (isCancelled) return;
        if (typeof document !== "undefined" && document.visibilityState === "visible") {
          await fetchMessages(false);
        }
        scheduleNextPoll();
      }, delay);
    };

    scheduleNextPoll();

    return () => {
      isCancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCircleId, activeCircle?.isMember]);

  // Scroll to bottom on message updates
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMessage.trim() || !activeCircleId) return;

    const content = inputMessage.trim();
    setInputMessage("");
    setIsSending(true);

    try {
      const res = await sendGroupChatMessage({
        data: { groupId: activeCircleId, content },
      });

      if (res.success) {
        setMessages((prev) => [...prev, res.message]);
        onRefreshCircles();
      }
    } catch (err: any) {
      toast.error(err.message || "Could not send message.");
      setInputMessage(content); // restore content so user can retry
    } finally {
      setIsSending(false);
    }
  };

  const handleBlockUser = async (targetUserId: string, targetName: string) => {
    if (
      !confirm(
        `Are you sure you want to block ${targetName}? Their messages and posts will be hidden.`,
      )
    ) {
      return;
    }
    try {
      const res = await toggleBlockMember({ data: { targetUserId } });
      if (res.success) {
        toast.success(res.message);
        fetchMessages(true);
      }
    } catch (err: any) {
      toast.error(err.message || "Could not block member.");
    }
    setOpenMsgMenuId(null);
  };

  return (
    <div className="bg-white rounded-3xl border border-[#F1D6E2] shadow-[0_2px_8px_rgba(92,29,74,0.04)] overflow-hidden flex flex-col md:flex-row min-h-[600px] h-[calc(100vh-280px)]">
      {/* Circle selector list */}
      <div className="w-full md:w-72 border-r border-[#F1D6E2] bg-[#FAF5F8]/40 flex flex-col shrink-0">
        <div className="p-4 border-b border-[#F1D6E2]">
          <h4 className="font-serif text-lg font-bold text-[#4A1535]">Chat Rooms</h4>
          <p className="text-[11px] text-[#8B5B7D]">Encrypted peer conversations</p>
        </div>

        <div className="overflow-y-auto flex-1 p-2 space-y-1">
          {circles.length === 0 ? (
            <div className="p-4 text-center text-xs text-[#8B5B7D]">No circles available yet.</div>
          ) : (
            circles.map((c) => (
              <button
                key={c.id}
                onClick={() => onSelectCircle(c.id)}
                className={`w-full text-left p-3 rounded-2xl transition-all flex items-center justify-between ${
                  activeCircleId === c.id
                    ? "bg-white shadow-xs border border-[#F1D6E2]"
                    : "hover:bg-white/60"
                }`}
              >
                <div className="min-w-0 pr-2">
                  <span className="font-serif font-bold text-xs text-[#4A1535] block truncate">
                    {c.name}
                  </span>
                  <span className="text-[10px] text-[#8B5B7D] block truncate">
                    {c.isMember
                      ? `${c.memberCount} members`
                      : c.joinRequestStatus === "PENDING"
                        ? "Request Pending"
                        : "Not joined"}
                  </span>
                </div>
                {!c.isMember && <Lock className="h-3 w-3 text-[#8B5B7D] shrink-0" />}
              </button>
            ))
          )}
        </div>
      </div>

      {/* Active Room */}
      <div className="flex-1 flex flex-col bg-white">
        {/* Room Header */}
        <div className="p-4 border-b border-[#F1D6E2] flex items-center justify-between bg-white shrink-0">
          <div>
            <h4 className="font-serif text-base md:text-lg font-bold text-[#4A1535]">
              {activeCircle ? activeCircle.name : "Select a Chat Room"}
            </h4>
            <p className="text-[11px] text-[#8B5B7D]">
              {activeCircle ? activeCircle.description : "Encrypted community discussion room"}
            </p>
          </div>
          <button
            onClick={() => fetchMessages(true)}
            className="p-2 rounded-full text-[#8B5B7D] hover:bg-[#FAF1F6]"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Message View Area */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-3.5 bg-[#FFFDFE]">
          {!activeCircle ? (
            <div className="h-full flex items-center justify-center text-xs text-[#8B5B7D]">
              Select a room to begin chatting.
            </div>
          ) : !activeCircle.isMember ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3">
              <div className="h-12 w-12 rounded-2xl bg-[#FAF1F6] border border-[#EDCFDD] flex items-center justify-center">
                <Lock className="h-6 w-6 text-[#5C1D4A]" />
              </div>
              <h4 className="font-serif text-base font-bold text-[#4A1535]">Room is Protected</h4>
              <p className="text-xs text-[#7A4C6D] max-w-sm">
                You must be an approved member of &ldquo;{activeCircle.name}&rdquo; to view messages
                and coordinate with members.
              </p>
              {activeCircle.joinRequestStatus === "PENDING" ? (
                <div className="flex flex-col items-center gap-2 pt-1">
                  <span className="px-3 py-1 rounded-full text-[10px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">
                    Request Pending
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!activeCircle.pendingRequestId) return;
                      if (!confirm(`Cancel your pending request to join "${activeCircle.name}"?`))
                        return;
                      try {
                        await cancelGroupJoinRequest({
                          data: { requestId: activeCircle.pendingRequestId },
                        });
                        toast.success("Join request cancelled.");
                        onRefreshCircles();
                      } catch (err: any) {
                        toast.error(err.message || "Could not cancel request.");
                        onRefreshCircles();
                      }
                    }}
                    className="px-4 py-1.5 rounded-full border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 transition cursor-pointer"
                  >
                    Cancel Request
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setRequestModalGroup(activeCircle)}
                  className="px-5 py-2 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition cursor-pointer"
                >
                  Request to Join
                </button>
              )}
            </div>
          ) : loading ? (
            <div className="h-full flex items-center justify-center text-xs text-[#8B5B7D] gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-[#5C1D4A]" />
              Loading room conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2 text-[#8B5B7D]">
              <MessageSquare className="h-8 w-8 text-[#5C1D4A]" />
              <p className="text-xs">No messages yet in this circle.</p>
              <p className="text-[11px]">Start the conversation below.</p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = msg.isCurrentUser;
              const timeAgo = formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true });

              return (
                <div
                  key={msg.id}
                  className={`flex items-start gap-2.5 ${isMe ? "justify-end" : "justify-start"}`}
                >
                  {!isMe && (
                    <div className="h-7 w-7 rounded-full overflow-hidden bg-[#FAF1F6] text-[#5C1D4A] font-bold text-[10px] flex items-center justify-center shrink-0 border border-[#EDCFDD] mt-1">
                      {msg.senderAvatar ? (
                        <img
                          src={msg.senderAvatar}
                          alt={msg.senderName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span>{msg.senderName.charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                  )}

                  <div className={`group relative max-w-[75%] md:max-w-[65%]`}>
                    <div
                      className={`rounded-2xl px-4 py-2.5 text-xs md:text-sm leading-relaxed shadow-2xs ${
                        isMe
                          ? "bg-[#5C1D4A] text-white rounded-tr-xs"
                          : "bg-[#FAF5F8] border border-[#F1D6E2] text-[#4A1535] rounded-tl-xs"
                      }`}
                    >
                      {!isMe && (
                        <div className="flex items-center gap-1.5 mb-1 font-semibold text-[11px] text-[#5C1D4A]">
                          <span>{msg.senderName}</span>
                          {msg.isModerator && (
                            <span className="text-[9px] px-1 py-0.2 bg-[#F1D6E2] text-[#5C1D4A] rounded-full">
                              Mod
                            </span>
                          )}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      <span
                        className={`text-[9px] block text-right mt-1 ${
                          isMe ? "text-white/70" : "text-[#8B5B7D]"
                        }`}
                      >
                        {timeAgo}
                      </span>
                    </div>

                    {/* Report / Block options for other members */}
                    {!isMe && (
                      <div className="absolute right-0 top-0 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => setOpenMsgMenuId(openMsgMenuId === msg.id ? null : msg.id)}
                          className="p-1 rounded-full bg-white shadow-xs border border-[#F1D6E2] text-[#8B5B7D]"
                        >
                          <MoreVertical className="h-3 w-3" />
                        </button>
                        {openMsgMenuId === msg.id && (
                          <div className="absolute right-0 top-6 z-20 w-36 bg-white rounded-xl shadow-lg border border-[#F1D6E2] py-1 text-xs">
                            <button
                              onClick={() => {
                                onOpenReportModal(
                                  "MESSAGE",
                                  msg.id,
                                  `Message from ${msg.senderName}`,
                                );
                                setOpenMsgMenuId(null);
                              }}
                              className="w-full text-left px-3 py-1.5 hover:bg-[#FAF1F6] text-red-600 flex items-center gap-1.5"
                            >
                              <Flag className="h-3 w-3" /> Report
                            </button>
                            <button
                              onClick={() => handleBlockUser(msg.senderId, msg.senderName)}
                              className="w-full text-left px-3 py-1.5 hover:bg-[#FAF1F6] text-[#4A1535] flex items-center gap-1.5"
                            >
                              <UserX className="h-3 w-3" /> Block Member
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        {activeCircle?.isMember && (
          <form
            onSubmit={handleSend}
            className="p-3 md:p-4 border-t border-[#F1D6E2] bg-white flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              placeholder={`Message ${activeCircle.name}...`}
              maxLength={2000}
              className="flex-1 px-4 py-2.5 rounded-full border border-[#F1D6E2] bg-[#FAF5F8]/60 text-xs md:text-sm text-[#4A1535] focus:outline-none focus:border-[#5C1D4A] focus:bg-white transition"
            />
            <button
              type="submit"
              disabled={isSending || !inputMessage.trim()}
              className="px-5 py-2.5 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition disabled:opacity-50 flex items-center gap-1.5"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send</span>
            </button>
          </form>
        )}
      </div>

      <GroupJoinRequestModal
        group={requestModalGroup}
        submitting={requestSubmitting}
        onClose={() => setRequestModalGroup(null)}
        onSubmit={async (groupId, message) => {
          setRequestSubmitting(true);
          try {
            const res = await requestToJoinGroup({ data: { groupId, message } });
            if (res.success) {
              toast.success("Join request sent! Awaiting creator/administrator approval.");
              setRequestModalGroup(null);
              onRefreshCircles();
            }
          } catch (err: any) {
            toast.error(err.message || "Could not send join request.");
          } finally {
            setRequestSubmitting(false);
          }
        }}
      />
    </div>
  );
}
