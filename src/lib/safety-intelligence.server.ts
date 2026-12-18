import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { verifyJWT } from "./auth.server.ts";
import { z } from "zod";
import {
  type SafetyIntelligencePayload,
  type SafetyFactorWeight,
  type NearbyInsight,
  type RouteOption,
  type AreaSafetyData,
  type CurrentConditionData,
  type KeyInsightItem,
  type DataQualitySummary,
  type AnalysisContext,
  type TimeFilterOption,
  safetyQueryInputSchema,
  routeQueryInputSchema,
} from "./safety-intelligence-types.ts";
import { getHistoricalCrimeContext } from "./safety-historical-crime.ts";
import { getCommunitySafetyContext } from "./safety-community-context.ts";
import { getLiveEnvironmentalConditions } from "./safety-weather.ts";
import { calculateContextualSafetyScore } from "./safety-scoring-engine.ts";
import { planSaferRouteWithContext } from "./safety-routing.ts";
import { computeSafetyRiskML } from "./ml-service.server.ts";

const COOKIE_NAME = "sheield_session";

// Re-export types for consumers
export type {
  SafetyIntelligencePayload,
  SafetyFactorWeight,
  NearbyInsight,
  RouteOption,
  AreaSafetyData,
  CurrentConditionData,
  KeyInsightItem,
  DataQualitySummary,
};

/**
 * Standard baseline factor weights (documented in methodology)
 * Initial state is null/unavailable until evaluated by the pure scoring engine.
 */
export const DEFAULT_SAFETY_FACTOR_WEIGHTS: SafetyFactorWeight[] = [
  {
    id: "historical_crime",
    label: "Historical Crime Context",
    percentage: 30,
    value: null,
    contribution: null,
    availability: "unavailable",
    color: "#F35B63",
    explanation: "Official NCRB historical crime database at district/metropolitan resolution.",
    sourceTimestamp: null,
  },
  {
    id: "community_reports",
    label: "Community Reports",
    percentage: 25,
    value: null,
    contribution: null,
    availability: "unavailable",
    color: "#F5B83D",
    explanation: "Reviewed community reports and safety hazard submissions within query corridor.",
    sourceTimestamp: null,
  },
  {
    id: "lighting_infra",
    label: "Lighting & Infrastructure",
    percentage: 20,
    value: null,
    contribution: null,
    availability: "unavailable",
    color: "#26B875",
    explanation: "Municipal street illumination telemetry and verified lighting outages.",
    sourceTimestamp: null,
  },
  {
    id: "transport_access",
    label: "Transport Availability",
    percentage: 15,
    value: null,
    contribution: null,
    availability: "unavailable",
    color: "#8C4BB1",
    explanation: "Verified 24/7 safe havens and operational transit accessibility.",
    sourceTimestamp: null,
  },
  {
    id: "current_conditions",
    label: "Current Conditions (Weather/Traffic)",
    percentage: 10,
    value: null,
    contribution: null,
    availability: "unavailable",
    color: "#26B875",
    explanation: "Real-time meteorological observations and verified sensor feeds.",
    sourceTimestamp: null,
  },
];

// ---------------------------------------------------------------------------
// 1. Server Function: Fetch Safety Intelligence Data
// ---------------------------------------------------------------------------
export const getSafetyIntelligenceData = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload =
      data && typeof data === "object" && "data" in data
        ? (data as Record<string, unknown>).data
        : data;
    const parsed = safetyQueryInputSchema.safeParse(payload || {});
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid query parameters");
    }
    return parsed.data;
  })
  .handler(async ({ data }): Promise<SafetyIntelligencePayload> => {
    const startedAt = Date.now();
    const requestId = `si_${startedAt}_${Math.random().toString(36).slice(2, 8)}`;
    const { db } = await import("./db");
    const token = getCookie(COOKIE_NAME);

    let dbUserId: string | null = null;
    let userName = "Safety Member";

    if (token) {
      try {
        const payload = await verifyJWT(token);
        if (payload?.userId) {
          dbUserId = payload.userId;
          try {
            const user = await db.user.findUnique({
              where: { id: payload.userId },
              select: { full_name: true, safety_score: true, is_suspended: true },
            });
            if (user?.is_suspended) {
              dbUserId = null;
            } else if (user?.full_name) {
              userName = user.full_name;
            }
          } catch {
            // use default
          }
        }
      } catch (err) {
        console.warn("Auth token check notice in safety intelligence:", err);
      }
    }

    const defaultLat = 22.5735;
    const defaultLng = 88.4331;
    const lat = data.lat ?? defaultLat;
    const lng = data.lng ?? defaultLng;
    const locationName = data.areaName || "Salt Lake, Sector V, Kolkata";

    // Steps 1-3: Query historical crime, community context, and live weather in parallel with error isolation
    const [hcSettled, ccSettled, ecSettled] = await Promise.allSettled([
      getHistoricalCrimeContext({
        locationName,
        lat,
        lng,
        district: data.district,
        city: data.city,
        state: data.state,
      }),
      getCommunitySafetyContext({
        lat,
        lng,
        radiusKm: data.radiusKm ?? 1,
        routeGeometry: data.routeGeometry ?? null,
        routeId: data.routeId ?? null,
      }),
      getLiveEnvironmentalConditions({
        lat,
        lng,
      }),
    ]);

    if (hcSettled.status === "rejected") {
      console.warn("Notice: Historical crime context retrieval fallback:", hcSettled.reason);
    }
    const historicalCrime =
      hcSettled.status === "fulfilled"
        ? hcSettled.value
        : {
            availability: "unavailable" as const,
            geographicLevel: null,
            matchedEntity: null,
            stateUt: null,
            reportingYear: null,
            baselineScore: null,
            violentCrimeCount: null,
            crimesAgainstWomenCount: null,
            ratePerLakh: null,
            sourceAttribution: null,
            explanation: "Historical crime telemetry currently unreachable.",
            limitations: [
              "Historical records temporarily unavailable due to upstream connectivity.",
            ],
          };

    if (ccSettled.status === "rejected") {
      console.warn("Notice: Community context retrieval fallback:", ccSettled.reason);
    }
    const communityContext =
      ccSettled.status === "fulfilled"
        ? ccSettled.value
        : {
            availability: "unavailable" as const,
            totalReportsInArea: 0,
            activeHazardsCount: 0,
            verifiedHazardsCount: 0,
            unverifiedHazardsCount: 0,
            resolvedCount: 0,
            safeHavensCount: 0,
            lightingIssuesCount: 0,
            transitIssuesCount: 0,
            communitySafetyIndex: 70,
            evaluatedReports: [],
            nearbyInsights: [],
            mapMarkers: [],
            explanation: "Community reporting feeds currently unreachable.",
            limitations: [
              "Community telemetry temporarily unavailable due to upstream connectivity.",
            ],
            sourceHealth: {
              community: "unavailable" as const,
              news: "unavailable" as const,
              safeZones: "unavailable" as const,
              transit: "unavailable" as const,
            },
            searchRadiusMeters: (data.radiusKm ?? 1) * 1000,
          };

    if (ecSettled.status === "rejected") {
      console.warn("Notice: Environmental conditions retrieval fallback:", ecSettled.reason);
    }
    const environmentalConditions =
      ecSettled.status === "fulfilled"
        ? ecSettled.value
        : {
            temperature: null,
            conditionText: "Sensor telemetry unavailable",
            weatherCode: null,
            iconName: "offline" as const,
            rainChance: "Unavailable",
            rainProbability: null,
            visibility: "Unavailable",
            visibilityMeters: null,
            traffic: "Sensor telemetry unavailable",
            trafficStatus: "unavailable" as const,
            trafficProvider: "None",
            updatedAgo: "Unavailable",
            fetchedAt: null,
            observedAt: null,
            availability: "unavailable" as const,
            provider: "None",
          };

    // Step 4: Run pure scoring engine
    const scoringResult = calculateContextualSafetyScore({
      locationName,
      latitude: lat,
      longitude: lng,
      historicalCrime,
      communityContext,
      environmentalConditions,
      timeFilter: data.timeFilter,
    });

    // Step 5: Routes are dynamically requested by the user rather than pre-fabricated
    const routes: RouteOption[] = [];

    const analysisContext: AnalysisContext = {
      coordinates: { lat, lng },
      displayName: locationName,
      administrativeJurisdiction: {
        district: data.district || historicalCrime.matchedEntity || undefined,
        city: data.city || undefined,
        state: data.state || historicalCrime.stateUt || undefined,
      },
      radiusKm: data.radiusKm ?? 1,
      timeWindow: (data.timeFilter as TimeFilterOption) ?? "Current Location",
      selectedRouteId: data.routeId ?? null,
      selectedRouteLabel: data.routeLabel ?? null,
      selectedRouteGeometry: data.routeGeometry ?? null,
      requestVersion: Date.now(),
      assessedAt: new Date().toISOString(),
    };

    const durationMs = Date.now() - startedAt;
    console.info(
      `[SafetyIntelligenceAPI] requestId=${requestId} endpoint=getSafetyIntelligenceData method=POST routeId=${data.routeId || "none"} radiusKm=${data.radiusKm ?? 1} insights=${communityContext.nearbyInsights.length} overpass=${communityContext.sourceHealth?.overpass || "n/a"} durationMs=${durationMs}`,
    );

    return {
      areaAssessment: scoringResult.areaAssessment,
      keyInsights: scoringResult.keyInsights,
      currentConditions: environmentalConditions,
      nearbyInsights: communityContext.nearbyInsights,
      routes,
      factorWeights: scoringResult.factorWeights,
      dataQuality: scoringResult.dataQuality,
      analysisContext,
      sourceHealth: communityContext.sourceHealth,
      searchRadiusKm: data.radiusKm ?? 1,
      userLocation: {
        name: locationName,
        coordinates: { lat, lng },
      },
      mapFeatures: {
        markers: communityContext.mapMarkers,
        heatPoints: communityContext.mapMarkers.map((m) => ({
          lat: m.lat,
          lng: m.lng,
          intensity: m.severity === "CRITICAL" ? 1.0 : m.severity === "HIGH" ? 0.8 : 0.5,
        })),
        safeZonesCount: communityContext.safeHavensCount,
        incidentCount: communityContext.activeHazardsCount,
        lightingIssueCount: communityContext.lightingIssuesCount,
        transitStopCount: communityContext.transitIssuesCount,
      },
    };
  });

// ---------------------------------------------------------------------------
// 2. Server Function: Plan A Safer Route (Stage 3 Journey & Advisory Matching)
// ---------------------------------------------------------------------------
export const planSaferRoute = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload =
      data && typeof data === "object" && "data" in data
        ? (data as Record<string, unknown>).data
        : data;
    const parsed = routeQueryInputSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(parsed.error.errors[0]?.message || "Invalid route parameters");
    }
    return parsed.data;
  })
  .handler(async ({ data }) => {
    try {
      const result = await planSaferRouteWithContext({
        from: data.from,
        to: data.to,
        travelMode: data.travelMode,
        fromCoords: data.fromCoords,
        toCoords: data.toCoords,
      });

      return result;
    } catch (err: unknown) {
      console.error("Route planning error:", err);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        msg || "Failed to calculate route safety. Please check the addresses and try again.",
      );
    }
  });

// ---------------------------------------------------------------------------
// 3. Server Function: Search & Resolve Place Candidates (Ambiguity Resolution)
// ---------------------------------------------------------------------------
export const searchPlaceCandidates = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload =
      data && typeof data === "object" && "data" in data
        ? (data as Record<string, unknown>).data
        : data;
    const query = typeof payload === "string" ? payload : (payload as any)?.query;
    if (!query || typeof query !== "string" || query.trim().length < 2) {
      return { query: "" };
    }
    return { query: query.trim() };
  })
  .handler(async ({ data }) => {
    if (!data.query) return [];
    const { resolvePlaceCandidates } = await import("./safety-routing.ts");
    return await resolvePlaceCandidates(data.query);
  });

// ---------------------------------------------------------------------------
// 4. Server Function: Reverse Geocode Map Selection or GPS Coordinates
// ---------------------------------------------------------------------------
export const reverseGeocodePlace = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const payload =
      data && typeof data === "object" && "data" in data
        ? (data as Record<string, unknown>).data
        : data;
    const lat =
      typeof (payload as any)?.lat === "number"
        ? (payload as any).lat
        : parseFloat((payload as any)?.lat);
    const lng =
      typeof (payload as any)?.lng === "number"
        ? (payload as any).lng
        : parseFloat((payload as any)?.lng);
    if (isNaN(lat) || isNaN(lng)) {
      throw new Error("Valid latitude and longitude coordinates required for reverse geocoding");
    }
    return { lat, lng };
  })
  .handler(async ({ data }) => {
    const { reverseGeocodeCoordinate } = await import("./safety-routing.ts");
    return await reverseGeocodeCoordinate(data.lat, data.lng);
  });
