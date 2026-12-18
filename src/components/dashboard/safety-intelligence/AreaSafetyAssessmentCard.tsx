import React from "react";
import { Shield, Info, AlertCircle, RefreshCw } from "lucide-react";
import { SafetyScoreGauge } from "./SafetyScoreGauge";
import type { AreaSafetyData } from "@/lib/safety-intelligence-types";

interface AreaSafetyAssessmentCardProps {
  data: AreaSafetyData;
  onInfoClick?: () => void;
  isStale?: boolean;
  isRefreshing?: boolean;
}

export const AreaSafetyAssessmentCard: React.FC<AreaSafetyAssessmentCardProps> = ({
  data,
  onInfoClick,
  isStale = false,
  isRefreshing = false,
}) => {
  const isDataInsufficient =
    data.score === null ||
    data.status === "Data Insufficient" ||
    data.status === "Limited Evidence" ||
    data.status === "Assessment Unavailable";

  return (
    <div className="bg-[#FFFEFD] rounded-[22px] border border-[#F0E4E9] p-5 shadow-[0_4px_20px_-4px_rgba(110,45,98,0.05)] flex flex-col justify-between transition-all hover:shadow-[0_8px_25px_-4px_rgba(110,45,98,0.08)] relative">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="text-[#6E2D62] flex items-center justify-center">
            <Shield className="h-5 w-5 fill-[#6E2D62]/10 text-[#6E2D62]" strokeWidth={2.2} />
          </div>
          <h3 className="font-serif font-bold text-[#54204E] text-[15px] tracking-tight">
            Area Safety Assessment
          </h3>
        </div>

        {/* Freshness / Stale Indicator */}
        <div className="flex items-center gap-1.5">
          {isRefreshing && <RefreshCw className="h-3 w-3 text-[#8C4BB1] animate-spin" />}
          {isStale && (
            <span className="flex items-center gap-1 text-[10px] font-bold text-[#D97706] bg-[#FEF7EA] px-2 py-0.5 rounded-full border border-[#FDE68A]">
              <AlertCircle className="h-3 w-3" />
              <span>Cached</span>
            </span>
          )}
          <span className="text-[10px] font-semibold text-[#8C4BB1] bg-[#F8EBF0] px-2.5 py-0.5 rounded-full whitespace-nowrap">
            {data.updatedAgo}
          </span>
        </div>
      </div>

      {/* Main Content Body */}
      <div className="flex items-center gap-5 mt-4">
        {/* Circular Gauge */}
        <SafetyScoreGauge
          score={data.score}
          maxScore={data.maxScore}
          size={105}
          strokeWidth={9}
          showTwoToneTip={!isDataInsufficient}
          variant={isDataInsufficient ? "dynamic" : "green"}
        />

        {/* Info Column */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`text-[17px] font-bold leading-tight ${
                isDataInsufficient
                  ? "text-[#D97706]"
                  : data.status === "High Risk"
                    ? "text-[#F35B63]"
                    : data.status === "Caution Required"
                      ? "text-[#F5B83D]"
                      : "text-[#26B875]"
              }`}
            >
              {isDataInsufficient ? "Insufficient Verified Evidence" : data.status}
            </span>
            <button
              onClick={onInfoClick}
              title="Click to view assessment methodology and data governance"
              className="text-[#817180] hover:text-[#6E2D62] transition-colors p-0.5 rounded-full cursor-pointer"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-xs font-semibold text-[#302139] mt-1 truncate">{data.locationName}</p>
          <p className="text-[11px] text-[#817180] mt-1 leading-snug">{data.supportingText}</p>
          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
            {data.assessmentMethod === "RULE_BASED_EVIDENCE_INDEX" && (
              <span className="text-[9px] font-semibold text-[#6E2D62] bg-[#F8EBF0] px-2 py-0.5 rounded-full border border-[#E8D4E0]">
                Rule-Based Evidence Index
              </span>
            )}
            {typeof data.coveragePercentage === "number" && (
              <span
                className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                  data.coveragePercentage < 50
                    ? "text-[#92400E] bg-[#FEF7EA] border-[#FDE68A]"
                    : "text-[#817180] bg-[#FAF5F2] border-[#F0E4E9]"
                }`}
              >
                {data.coveragePercentage}% evidence coverage •{" "}
                {data.coveragePercentage >= 75
                  ? "High confidence"
                  : data.coveragePercentage >= 50
                    ? "Moderate confidence"
                    : "Low confidence"}
              </span>
            )}
            {data.geographicLevel && (
              <span className="text-[9px] uppercase tracking-wider font-bold text-[#817180] bg-[#FAF5F2] px-1.5 py-0.5 rounded border border-[#F0E4E9]">
                {data.geographicLevel} Resolution
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AreaSafetyAssessmentCard;
