import { useState, useEffect } from "react";
import { Lock, Send, X } from "lucide-react";

interface GroupJoinRequestModalProps {
  group: {
    id: string;
    name: string;
    description: string;
    isDemoGroup?: boolean;
  } | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (groupId: string, message: string) => Promise<void>;
}

export function GroupJoinRequestModal({
  group,
  submitting,
  onClose,
  onSubmit,
}: GroupJoinRequestModalProps) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!group) setMessage("");
  }, [group]);

  if (!group) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="join-request-modal-title"
    >
      <div className="bg-white rounded-3xl border border-[#F1D6E2] shadow-2xl max-w-md w-full p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-2xl bg-[#FAF1F6] border border-[#EDCFDD] text-[#5C1D4A] flex items-center justify-center shrink-0">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h3
                id="join-request-modal-title"
                className="font-serif font-bold text-lg text-[#4A1535]"
              >
                Request to Join Group
              </h3>
              <p className="text-[11px] text-[#8B5B7D]">
                Approval is required before viewing private messages
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-[#8B5B7D] hover:bg-[#FAF1F6] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="bg-[#FFF9F6] rounded-2xl border border-[#F1D6E2] p-4 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-serif font-bold text-sm text-[#4A1535]">{group.name}</span>
            {group.isDemoGroup && (
              <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                Demo Circle
              </span>
            )}
          </div>
          <p className="text-xs text-[#5A365F] leading-relaxed">{group.description}</p>
        </div>

        <div>
          <label
            htmlFor="join-request-message"
            className="block text-[11px] font-bold uppercase tracking-wider text-[#7A4C6D] mb-1.5"
          >
            Joining Message (Optional)
          </label>
          <textarea
            id="join-request-message"
            rows={3}
            maxLength={400}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Briefly introduce yourself or share why you'd like to join..."
            className="w-full rounded-2xl border border-[#F1D6E2] px-3.5 py-2.5 text-xs text-[#4A1535] focus:outline-none focus:border-[#5C1D4A]"
          />
          <div className="text-[10px] text-[#8B5B7D] text-right mt-1">{message.length}/400</div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-full text-xs font-semibold text-[#7A4C6D] hover:bg-[#FAF1F6] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void onSubmit(group.id, message)}
            className="px-5 py-2 rounded-full bg-[#5C1D4A] text-white text-xs font-semibold hover:bg-[#4A1535] transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? "Sending..." : "Send Request"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
