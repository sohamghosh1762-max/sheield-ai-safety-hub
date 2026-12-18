import React, { useState, useMemo } from "react";
import {
  AlertTriangle,
  Lightbulb,
  Bus,
  ShieldCheck,
  MapPin,
  ExternalLink,
  Navigation,
  Compass,
  RefreshCw,
  AlertCircle,
  Clock,
  Layers,
} from "lucide-react";
import { toast } from "sonner";
import type { NearbyInsight } from "@/lib/safety-intelligence-types";

export type InsightCategoryFilter =
  | "all"
  | "incident"
  | "safe_zone"
  | "transport"
  | "police"
  | "hospital"
  | "emergency"
  | "community"
  | "lighting";

export interface NearbySourceHealth {
  community: "available" | "unavailable" | "partial";
  news: "available" | "unavailable" | "partial";
  safeZones: "available" | "unavailable" | "partial";
  transit: "available" | "unavailable" | "partial";
  overpass?: "available" | "unavailable" | "partial";
}

interface NearbyInsightsPanelProps {
  insights: NearbyInsight[];
  locationName?: string;
  routeLabel?: string;
  lastUpdatedAt?: number;
  hasLocation?: boolean;
  radiusKm?: 1 | 3 | 5;
  onRadiusChange?: (radius: 1 | 3 | 5) => void;
  onSelectInsight?: (insight: NearbyInsight) => void;
  onViewAll?: (category?: InsightCategoryFilter) => void;
  onDetectLocation?: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isStale?: boolean;
  staleMetadata?: {
    locationName: string;
    radiusKm: number;
    timestamp: number;
  } | null;
  sourceHealth?: NearbySourceHealth;
  onGetDirections?: (destination: string, coords?: { lat: number; lng: number }) => void;
  locationError?: string | null;
}

function formatTimeAgo(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}

export const NearbyInsightsPanel: React.FC<NearbyInsightsPanelProps> = ({
  insights,
  locationName = "Salt Lake, Sector V, Kolkata",
  routeLabel,
  lastUpdatedAt,
  hasLocation = true,
  radiusKm = 1,
  onRadiusChange,
  onSelectInsight,
  onViewAll,
  onDetectLocation,
  onRefresh,
  isRefreshing = false,
  isLoading = false,
  error = null,
  onRetry,
  isStale = false,
  staleMetadata = null,
  sourceHealth,
  onGetDirections,
  locationError,
}) => {
  const [selectedFilter, setSelectedFilter] = useState<InsightCategoryFilter>("all");

  const isIncidentsUnavailable =
    sourceHealth?.community === "unavailable" && sourceHealth?.news === "unavailable";
  const isSafeZonesUnavailable = sourceHealth?.safeZones === "unavailable";
  const isTransportUnavailable =
    sourceHealth?.transit === "unavailable" && sourceHealth?.overpass === "unavailable";
  const isOverpassUnavailable = sourceHealth?.overpass === "unavailable";
  const isLightingUnavailable = sourceHealth?.community === "unavailable";

  const counts = useMemo(() => {
    return {
      all: error && insights.length === 0 ? "—" : insights.length,
      incident: isIncidentsUnavailable
        ? "—"
        : insights.filter((i) => i.category === "incident").length,
      safe_zone: isSafeZonesUnavailable
        ? "—"
        : insights.filter((i) => i.category === "safe_zone").length,
      transport: isTransportUnavailable
        ? "—"
        : insights.filter((i) => i.category === "transport").length,
      police: isOverpassUnavailable
        ? "—"
        : insights.filter((i) => i.category === "police").length,
      hospital: isOverpassUnavailable
        ? "—"
        : insights.filter((i) => i.category === "hospital").length,
      emergency: isOverpassUnavailable
        ? "—"
        : insights.filter((i) => i.category === "emergency").length,
      community: isLightingUnavailable
        ? "—"
        : insights.filter((i) => i.category === "community" || i.category === "lighting").length,
      lighting: isLightingUnavailable
        ? "—"
        : insights.filter((i) => i.category === "lighting").length,
    };
  }, [
    insights,
    isIncidentsUnavailable,
    isSafeZonesUnavailable,
    isTransportUnavailable,
    isOverpassUnavailable,
    isLightingUnavailable,
    error,
  ]);

  const filteredInsights = useMemo(() => {
    return insights.filter((item) => {
      if (selectedFilter === "all") return true;
      if (selectedFilter === "community") {
        return item.category === "community" || item.category === "lighting";
      }
      return item.category === selectedFilter;
    });
  }, [insights, selectedFilter]);

  const getCategoryIcon = (category: NearbyInsight["category"]) => {
    switch (category) {
      case "incident":
        return (
          <div className="h-8 w-8 rounded-xl bg-[#FDECEE] text-[#F35B63] flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4" strokeWidth={2.2} />
          </div>
        );
      case "lighting":
        return (
          <div className="h-8 w-8 rounded-xl bg-[#FEF7EA] text-[#F5B83D] flex items-center justify-center shrink-0">
            <Lightbulb className="h-4 w-4" strokeWidth={2.2} />
          </div>
        );
      case "transport":
        return (
          <div className="h-8 w-8 rounded-xl bg-[#F5ECF9] text-[#8C4BB1] flex items-center justify-center shrink-0">
            <Bus className="h-4 w-4" strokeWidth={2.2} />
          </div>
        );
      case "safe_zone":
      case "police":
      case "hospital":
      case "emergency":
        return (
          <div className="h-8 w-8 rounded-xl bg-[#E8F8F0] text-[#26B875] flex items-center justify-center shrink-0">
            <ShieldCheck className="h-4 w-4" strokeWidth={2.2} />
          </div>
        );
      default:
        return (
          <div className="h-8 w-8 rounded-xl bg-[#F5ECF9] text-[#8C4BB1] flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4" strokeWidth={2.2} />
          </div>
        );
    }
  };

  const getBadgeStyle = (variant: NearbyInsight["badgeVariant"]) => {
    switch (variant) {
      case "red":
        return "bg-[#FDECEE] text-[#F35B63] border border-[#FAD4D8]";
      case "amber":
        return "bg-[#FEF7EA] text-[#D97706] border border-[#FDE68A]";
      case "purple":
        return "bg-[#F5ECF9] text-[#8C4BB1] border border-[#E9D5FF]";
      case "green":
      default:
        return "bg-[#E8F8F0] text-[#26B875] border border-[#D1F2E2]";
    }
  };

  const filterTabs = [
    {
      id: "all",
      label: "All",
      count: counts.all,
      isUnavailable: Boolean(error && insights.length === 0),
    },
    {
      id: "incident",
      label: "Incidents",
      count: counts.incident,
      isUnavailable: isIncidentsUnavailable,
    },
    {
      id: "safe_zone",
      label: "Safe Zones",
      count: counts.safe_zone,
      isUnavailable: isSafeZonesUnavailable,
    },
    {
      id: "transport",
      label: "Transit",
      count: counts.transport,
      isUnavailable: isTransportUnavailable,
    },
    {
      id: "police",
      label: "Police",
      count: counts.police,
      isUnavailable: isOverpassUnavailable,
    },
    {
      id: "hospital",
      label: "Hospitals",
      count: counts.hospital,
      isUnavailable: isOverpassUnavailable,
    },
    {
      id: "emergency",
      label: "Emergency",
      count: counts.emergency,
      isUnavailable: isOverpassUnavailable,
    },
    {
      id: "community",
      label: "Community",
      count: counts.community,
      isUnavailable: isLightingUnavailable,
    },
  ];

  const getEmptyMessage = () => {
    const currentTab = filterTabs.find((t) => t.id === selectedFilter);
    if (currentTab?.isUnavailable) {
      return `Telemetry feed for ${currentTab.label} is currently offline or unreachable.`;
    }
    switch (selectedFilter) {
      case "incident":
        return "No verified incident records are currently available along this route. Missing records do not confirm an area is risk-free.";
      case "safe_zone":
        return `No verified 24/7 safe-zone facilities found within ${radiusKm} km.`;
      case "transport":
        return `No public transport stations or stops found within ${radiusKm} km.`;
      case "police":
        return `No police stations found within ${radiusKm} km of this corridor.`;
      case "hospital":
        return `No hospitals or emergency clinics found within ${radiusKm} km of this corridor.`;
      case "emergency":
        return `No emergency services found within ${radiusKm} km of this corridor.`;
      case "community":
      case "lighting":
        return `No verified community safety reports found within ${radiusKm} km.`;
      case "all":
      default:
        return `No nearby reports, facilities, or transit hubs found within ${radiusKm} km.`;
    }
  };

  // State: No location selected
  if (!hasLocation) {
    return (
      <div className="bg-[#FFFEFD] rounded-[22px] border border-[#F0E4E9] p-5 shadow-[0_4px_20px_-4px_rgba(110,45,98,0.05)] flex flex-col justify-center items-center text-center h-full min-h-[340px]">
        <div className="h-12 w-12 rounded-full bg-[#F5ECF9] text-[#6E2D62] flex items-center justify-center mb-3">
          <Compass className="h-6 w-6" />
        </div>
        <h3 className="font-serif font-bold text-[#54204E] text-base mb-1">
          Choose a location to see nearby insights
        </h3>
        <p className="text-xs text-[#817180] max-w-xs mb-4">
          Select an area from the location selector or enable your device GPS to view verified
          safety incidents, safe havens, and transit hubs.
        </p>
        {onDetectLocation && (
          <button
            onClick={onDetectLocation}
            className="px-4 py-2 rounded-full text-xs font-semibold bg-[#6E2D62] text-white hover:bg-[#54204E] transition shadow-xs cursor-pointer flex items-center gap-1.5"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>Use My Location</span>
          </button>
        )}
      </div>
    );
  }

  // State: Geolocation permission denied / error
  if (locationError) {
    return (
      <div className="bg-[#FFFEFD] rounded-[22px] border border-[#F0E4E9] p-5 shadow-[0_4px_20px_-4px_rgba(110,45,98,0.05)] flex flex-col justify-center items-center text-center h-full min-h-[340px]">
        <div className="h-12 w-12 rounded-full bg-[#FEF2F2] text-[#991B1B] flex items-center justify-center mb-3">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h3 className="font-serif font-bold text-[#991B1B] text-sm mb-1">
          Location Access Restricted
        </h3>
        <p className="text-xs text-[#817180] max-w-xs mb-4 leading-relaxed">{locationError}</p>
        <p className="text-[11px] text-[#A69AA5] mb-3">
          Showing fallback intelligence for Kolkata metropolitan corridor.
        </p>
        {onDetectLocation && (
          <button
            onClick={onDetectLocation}
            className="px-3.5 py-1.5 rounded-full text-xs font-semibold border border-[#F0E4E9] bg-white text-[#6E2D62] hover:bg-[#FDF4F7] transition cursor-pointer"
          >
            Retry Location Detection
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-[#FFFEFD] rounded-[22px] border border-[#F0E4E9] p-5 shadow-[0_4px_20px_-4px_rgba(110,45,98,0.05)] flex flex-col justify-between h-full transition-all hover:shadow-[0_8px_25px_-4px_rgba(110,45,98,0.08)]">
      {/* Header */}
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-serif font-bold text-[#54204E] text-[15px] tracking-tight flex items-center gap-1.5">
              <span>Nearby Insights</span>
              <span className="text-[#8C4BB1] font-sans text-xs">({radiusKm} km)</span>
            </h3>
            <p className="text-[11px] text-[#817180] truncate mt-0.5" title={routeLabel || locationName}>
              {routeLabel ? (
                <>
                  Route: <span className="font-medium text-[#54204E]">{routeLabel}</span>
                </>
              ) : (
                <>
                  Center: <span className="font-medium text-[#54204E]">{locationName}</span>
                </>
              )}
              {lastUpdatedAt ? (
                <span className="ml-1.5 text-[#A69AA5]">
                  • {formatTimeAgo(new Date(lastUpdatedAt))}
                </span>
              ) : null}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Compact Radius Switcher */}
            {onRadiusChange && (
              <div className="inline-flex rounded-full p-0.5 bg-[#F5ECF9] border border-[#F0E4E9]">
                {([1, 3, 5] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() => onRadiusChange(r)}
                    title={`Search within ${r} km`}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-all cursor-pointer ${
                      radiusKm === r
                        ? "bg-[#6E2D62] text-white shadow-xs"
                        : "text-[#6E2D62] hover:bg-white/60"
                    }`}
                  >
                    {r}k
                  </button>
                ))}
              </div>
            )}

            {/* Refresh Button */}
            {onRefresh && (
              <button
                onClick={onRefresh}
                title="Refresh nearby intelligence"
                disabled={isRefreshing || isLoading}
                className="p-1 rounded-full text-[#817180] hover:text-[#6E2D62] hover:bg-[#FDF4F7] transition cursor-pointer"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRefreshing || isLoading ? "animate-spin" : ""}`}
                />
              </button>
            )}

            {/* View All Button */}
            <button
              onClick={() => {
                if (onViewAll) onViewAll(selectedFilter);
                else toast.info("Opening full archive of nearby community insights");
              }}
              className="text-xs font-semibold text-[#8C4BB1] hover:text-[#6E2D62] transition-colors cursor-pointer whitespace-nowrap"
            >
              View All ({counts.all})
            </button>
          </div>
        </div>

        {/* Stale Results Notice (When query failed or background refresh failed, retaining previous verified radius) */}
        {staleMetadata && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#FEF7EA] border border-[#FDE68A] text-[11px] text-[#92400E] mt-2.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
              <span className="truncate">
                Showing previous {staleMetadata.radiusKm} km results (
                {formatTimeAgo(new Date(staleMetadata.timestamp))}).
                {error ? " Update failed." : " Refresh pending."}
              </span>
            </div>
            {onRetry && (
              <button
                onClick={onRetry}
                className="font-bold underline hover:text-[#B45309] shrink-0 cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* Partial Provider Telemetry Notice */}
        {!staleMetadata &&
          (sourceHealth?.community === "unavailable" ||
            sourceHealth?.news === "unavailable" ||
            sourceHealth?.safeZones === "unavailable" ||
            sourceHealth?.transit === "unavailable") &&
          insights.length > 0 && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F5ECF9] border border-[#E9D5FF] text-[10px] text-[#6E2D62] mt-2">
              <AlertCircle className="h-3 w-3 shrink-0 text-[#8C4BB1]" />
              <span className="truncate">
                Some data feeds unreachable (
                {[
                  sourceHealth?.community === "unavailable" && "Community",
                  sourceHealth?.news === "unavailable" && "News",
                  sourceHealth?.safeZones === "unavailable" && "Safe Zones",
                  sourceHealth?.transit === "unavailable" && "Transit",
                ]
                  .filter(Boolean)
                  .join(", ")}
                ). Showing available verified points.
              </span>
            </div>
          )}

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 mt-3 scrollbar-none">
          {filterTabs.map((tab) => {
            const isActive = selectedFilter === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setSelectedFilter(tab.id as InsightCategoryFilter)}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-all shrink-0 flex items-center gap-1 cursor-pointer ${
                  isActive
                    ? "bg-[#6E2D62] text-white shadow-xs"
                    : "bg-white text-[#6E2D62] border border-[#F0E4E9] hover:bg-[#FDF4F7]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[9px] font-bold ${
                    isActive ? "bg-white/25 text-white" : "bg-[#F8EBF0] text-[#6E2D62]"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Insights List / Error / Loading States */}
      <div className="space-y-2.5 mt-3 flex-1 overflow-hidden">
        {error && insights.length === 0 ? (
          <div className="py-7 px-3 text-center my-auto flex flex-col items-center justify-center">
            <div className="h-10 w-10 mx-auto rounded-full bg-[#FEF2F2] text-[#991B1B] flex items-center justify-center mb-2.5 border border-[#FAD4D8]">
              <AlertCircle className="h-5 w-5" />
            </div>
            <h4 className="font-serif font-bold text-sm text-[#991B1B] mb-1">
              Could not fetch real-time intelligence data
            </h4>
            <p className="text-xs text-[#817180] max-w-xs mb-3.5 leading-relaxed">{error}</p>
            {onRetry && (
              <button
                onClick={onRetry}
                className="px-4 py-1.5 rounded-full text-xs font-semibold bg-[#6E2D62] text-white hover:bg-[#54204E] transition cursor-pointer flex items-center gap-1.5 shadow-xs"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Retry</span>
              </button>
            )}
          </div>
        ) : isLoading && insights.length === 0 ? (
          <div className="py-8 px-4 text-center my-auto flex flex-col items-center justify-center">
            <RefreshCw className="h-6 w-6 text-[#8C4BB1] animate-spin mx-auto mb-2.5" />
            <p className="text-xs font-semibold text-[#54204E]">
              Scanning {radiusKm} km radius around {locationName}...
            </p>
            <p className="text-[11px] text-[#817180] mt-1">
              Retrieving verified facilities, community hazard reports, and transit points
            </p>
          </div>
        ) : filteredInsights.length === 0 ? (
          <div className="py-7 text-center">
            <div className="h-9 w-9 mx-auto rounded-full bg-[#F5ECF9] text-[#6E2D62] flex items-center justify-center mb-2">
              <Layers className="h-4.5 w-4.5" />
            </div>
            <p className="text-xs text-[#54204E] font-medium leading-tight">{getEmptyMessage()}</p>
            {radiusKm < 5 && onRadiusChange && (
              <button
                onClick={() => onRadiusChange(radiusKm === 1 ? 3 : 5)}
                className="mt-2.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#F5ECF9] text-[#6E2D62] hover:bg-[#EBDCF2] transition cursor-pointer"
              >
                Expand radius to {radiusKm === 1 ? "3 km" : "5 km"}
              </button>
            )}
          </div>
        ) : (
          filteredInsights.slice(0, 4).map((item) => (
            <div
              key={item.id}
              onClick={() => onSelectInsight?.(item)}
              className="p-2 -mx-1.5 rounded-xl hover:bg-[#FDF7F9] transition-all cursor-pointer group border border-transparent hover:border-[#F0E4E9]"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {getCategoryIcon(item.category)}
                  <div className="min-w-0 flex-1">
                    {/* Title with Category / Source Badge */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4 className="text-xs font-bold text-[#302139] group-hover:text-[#6E2D62] transition-colors truncate leading-tight">
                        {item.title}
                      </h4>
                      {item.sourceType === "NEWS" && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-purple-50 text-[#6E2D62] border border-purple-200 shrink-0">
                          News
                        </span>
                      )}
                      {item.sourceType === "COMMUNITY" && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-blue-50 text-[#2563EB] border border-blue-200 shrink-0">
                          Community
                        </span>
                      )}
                      {item.sourceType === "FACILITY" && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-50 text-[#059669] border border-emerald-200 shrink-0">
                          Safe Zone
                        </span>
                      )}
                      {item.sourceType === "TRANSIT" && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-fuchsia-50 text-[#8C4BB1] border border-fuchsia-200 shrink-0">
                          Transit
                        </span>
                      )}
                    </div>

                    {/* Location & Distance / Area Overlap */}
                    <p className="text-[11px] text-[#817180] truncate mt-0.5">
                      {item.location} •{" "}
                      {item.areaOverlap ? (
                        <span className="text-[#8C4BB1] font-semibold">Area overlap</span>
                      ) : (
                        <span className="font-semibold text-[#54204E]">{item.distance}</span>
                      )}
                    </p>

                    {/* Factual Subtitle / Hours */}
                    <p className="text-[10px] text-[#A69AA5] truncate mt-0.5">
                      {item.operatingHours
                        ? `Hours: ${item.operatingHours}`
                        : item.incidentDate
                          ? `Occurred: ${new Date(item.incidentDate).toLocaleDateString()}`
                          : item.timeAgo}
                    </p>
                  </div>
                </div>

                {/* Right Badge */}
                <span
                  className={`text-[9px] font-bold px-2 py-0.5 rounded-full shrink-0 uppercase tracking-tight whitespace-nowrap ${getBadgeStyle(
                    item.badgeVariant,
                  )}`}
                >
                  {item.severity}
                </span>
              </div>

              {/* Action Buttons on Hover */}
              <div className="flex items-center gap-2 mt-1.5 pt-1.5 border-t border-[#F0E4E9]/50 text-[10px] text-[#8C4BB1]">
                {item.coordinates || (item.bbox && item.bbox.length === 4) ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectInsight?.(item);
                    }}
                    className="font-semibold hover:underline flex items-center gap-1 cursor-pointer text-[#8C4BB1]"
                  >
                    <MapPin className="h-2.5 w-2.5" />
                    <span>Show on map</span>
                  </button>
                ) : (
                  <span
                    className="flex items-center gap-1 text-[10px] text-gray-400 cursor-not-allowed"
                    title="Specific map coordinates unavailable for this broad report"
                  >
                    <MapPin className="h-2.5 w-2.5" />
                    <span>Location approximate</span>
                  </span>
                )}

                {item.sourceUrl && (
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="font-semibold text-[#6E2D62] hover:underline flex items-center gap-1 ml-auto"
                  >
                    <span>Read source</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}

                {item.canRoute && onGetDirections && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onGetDirections(item.location, item.coordinates || undefined);
                    }}
                    className="font-semibold text-[#26B875] hover:underline flex items-center gap-1 ml-auto cursor-pointer"
                  >
                    <Navigation className="h-2.5 w-2.5" />
                    <span>Directions</span>
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer Info Strip */}
      <div className="pt-2.5 mt-2 border-t border-[#F0E4E9] flex items-center justify-between text-[10px] text-[#817180]">
        <span>
          Showing top {Math.min(4, filteredInsights.length)} of {counts.all} nearby points
        </span>
        <button
          onClick={() => {
            if (onViewAll) onViewAll(selectedFilter);
          }}
          className="font-semibold text-[#6E2D62] hover:underline cursor-pointer"
        >
          View Full List →
        </button>
      </div>
    </div>
  );
};
