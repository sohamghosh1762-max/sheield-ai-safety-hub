import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { AreaSafetyAssessmentCard } from "./safety-intelligence/AreaSafetyAssessmentCard";
import { KeyInsightsCard } from "./safety-intelligence/KeyInsightsCard";
import { CurrentConditionsCard } from "./safety-intelligence/CurrentConditionsCard";
import { SafetyMap } from "./safety-intelligence/SafetyMap";
import {
  NearbyInsightsPanel,
  InsightCategoryFilter,
} from "./safety-intelligence/NearbyInsightsPanel";
import { NearbyInsightsModal } from "./safety-intelligence/NearbyInsightsModal";
import { RoutePlanner, TravelMode } from "./safety-intelligence/RoutePlanner";
import { RouteComparisonCards } from "./safety-intelligence/RouteComparisonCards";
import { SafetyFactorsCard } from "./safety-intelligence/SafetyFactorsCard";
import { NcrbHistoricalIntelligenceCard } from "./safety-intelligence/NcrbHistoricalIntelligenceCard";
import {
  getSafetyIntelligenceData,
  reverseGeocodePlace,
  DEFAULT_SAFETY_FACTOR_WEIGHTS,
} from "@/lib/safety-intelligence.server";
import {
  analyzeRouteSafetyWithXgboost,
  getXgboostModelStatus,
  explainRouteAnalysis,
  type XgboostModelStatus,
} from "@/lib/safety-intelligence-xgboost.server";
import { getReportedIncidentsForMap } from "@/lib/news-incident-admin.server";
import type { ReportedIncidentMapItem } from "@/lib/incident-extraction-types";
import {
  DEFAULT_ASSESSMENT_LOCATION,
  type SafetyIntelligencePayload,
  type NearbyInsight,
  type RouteOption,
  type TimeFilterOption,
  type PlaceCandidate,
  type ActiveJourneyResult,
  type AssessmentLocation,
} from "@/lib/safety-intelligence-types";
import { useLocationWeather } from "./location-weather-hooks";
import { toast } from "sonner";
import {
  MapPin,
  RefreshCw,
  AlertCircle,
  ShieldAlert,
  Info,
  CheckCircle2,
  X,
  Compass,
  Newspaper,
  ExternalLink,
  ChevronRight,
  Shield,
  Clock,
} from "lucide-react";

interface SafetyIntelligenceViewProps {
  dbUser?: unknown;
}

export const SafetyIntelligenceView: React.FC<SafetyIntelligenceViewProps> = () => {
  const [timeFilter, setTimeFilter] = useState<TimeFilterOption>("Current Location");
  const [activeRouteId, setActiveRouteId] = useState<string>("fastest-baseline");
  const [isPlanningRoute, setIsPlanningRoute] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isStale, setIsStale] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showDataQualityModal, setShowDataQualityModal] = useState<boolean>(false);
  const [xgbModelStatus, setXgbModelStatus] = useState<XgboostModelStatus | null>(null);
  const [routeRecommendation, setRouteRecommendation] = useState<string | undefined>(undefined);
  const [routeNotifications, setRouteNotifications] = useState<
    Array<{ title: string; message: string; sourceInfo?: string; incidentDate?: string }>
  >([]);
  const [routeAlertsEnabled, setRouteAlertsEnabled] = useState<boolean>(true);
  const [aiExplanation, setAiExplanation] = useState<{
    explanation: string;
    provider: string;
    model?: string;
  } | null>(null);
  const [isExplainingRoute, setIsExplainingRoute] = useState<boolean>(false);

  useEffect(() => {
    getXgboostModelStatus()
      .then((status) => setXgbModelStatus(status))
      .catch(() => {});
  }, []);

  const {
    location: sharedLocation,
    detectGpsLocation,
    setManualLocation,
    syncWeatherFromSafetyIntelligence,
  } = useLocationWeather();

  // Authoritative assessment location and separate device GPS state
  const [assessmentLocation, setAssessmentLocation] = useState<AssessmentLocation>(() => ({
    name: sharedLocation.displayName,
    lat: sharedLocation.lat,
    lng: sharedLocation.lng,
    district: sharedLocation.district,
    city: sharedLocation.city,
    state: sharedLocation.state,
  }));
  const [deviceGpsCoords, setDeviceGpsCoords] = useState<{ lat: number; lng: number } | null>(() =>
    sharedLocation.source === "gps" ? { lat: sharedLocation.lat, lng: sharedLocation.lng } : null,
  );

  const [activeJourney, setActiveJourney] = useState<ActiveJourneyResult | null>(null);
  const [selectedEndpoints, setSelectedEndpoints] = useState<{
    from?: { name: string; lat: number; lng: number } | null;
    to?: { name: string; lat: number; lng: number } | null;
  }>({});

  // Nearby Insights Panel & Modal State
  const [nearbyRadiusKm, setNearbyRadiusKm] = useState<1 | 3 | 5>(1);
  const nearbyRadiusKmRef = useRef<1 | 3 | 5>(1);
  const [isNearbyModalOpen, setIsNearbyModalOpen] = useState(false);
  const [nearbyModalCategory, setNearbyModalCategory] = useState<InsightCategoryFilter>("all");
  const [focusedMapFeature, setFocusedMapFeature] = useState<{
    id: string;
    type?: string;
    coords?: { lat: number; lng: number };
    bbox?: [number, number, number, number] | null;
    title?: string;
  } | null>(null);
  const [externalDestination, setExternalDestination] = useState<{
    name: string;
    lat?: number;
    lng?: number;
  } | null>(null);
  const routePlannerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    nearbyRadiusKmRef.current = nearbyRadiusKm;
  }, [nearbyRadiusKm]);

  // Route Request Concurrency & Invalidation Tracking
  const routeRequestSeqRef = useRef<number>(0);
  const activeRouteSnapshotRef = useRef<{
    from: string;
    to: string;
    mode: TravelMode;
    fromCoords?: { lat: number; lng: number };
    toCoords?: { lat: number; lng: number };
  } | null>(null);
  const routeAbortControllerRef = useRef<AbortController | null>(null);

  const handleInvalidateRoute = useCallback(() => {
    // 1. Invalidate route request sequence so any pending in-flight response is discarded
    ++routeRequestSeqRef.current;
    activeRouteSnapshotRef.current = null;

    // 2. Abort in-flight route calculation if active
    if (routeAbortControllerRef.current) {
      routeAbortControllerRef.current.abort();
      routeAbortControllerRef.current = null;
    }

    // 3. Clear obsolete journey, route geometry, and loading state
    setActiveJourney(null);
    setData((prev) => ({ ...prev, routes: [] }));
    setJourneyResult(null);
    setIsPlanningRoute(false);
  }, []);

  // Location Assessment Concurrency & Sequence Tracking
  const assessmentRequestSeqRef = useRef<number>(0);
  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const assessmentLocationRef = useRef<AssessmentLocation>(DEFAULT_ASSESSMENT_LOCATION);
  const lastCompletedLocationRef = useRef<AssessmentLocation>(DEFAULT_ASSESSMENT_LOCATION);
  const lastSuccessfulRadiusRef = useRef<1 | 3 | 5>(1);
  const isPageVisibleRef = useRef<boolean>(true);
  const lastFetchedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    assessmentLocationRef.current = assessmentLocation;
  }, [assessmentLocation]);

  // Initial state structure
  const [data, setData] = useState<SafetyIntelligencePayload>({
    areaAssessment: {
      score: null,
      maxScore: 100,
      status: "Data Insufficient",
      statusColor: "#817180",
      locationName: DEFAULT_ASSESSMENT_LOCATION.name,
      latitude: DEFAULT_ASSESSMENT_LOCATION.lat,
      longitude: DEFAULT_ASSESSMENT_LOCATION.lng,
      geographicLevel: "DISTRICT",
      supportingText: "Evaluating real-time safety telemetry...",
      updatedAgo: "Connecting...",
      calculatedAt: null,
      methodologyVersion: "v2.2.0-contextual",
      isDemonstration: false,
      assessmentMethod: "RULE_BASED_EVIDENCE_INDEX",
      coveragePercentage: null,
      limitations: [
        "Historical records reflect district/metropolitan aggregate resolution (NCRB).",
        "Community reports depend on commuter participation.",
      ],
    },
    keyInsights: [],
    currentConditions: {
      temperature: null,
      conditionText: "Connecting to meteorological station...",
      weatherCode: null,
      iconName: "cloud-sun",
      rainChance: "Measuring...",
      rainProbability: null,
      visibility: "Measuring...",
      visibilityMeters: null,
      traffic: "Checking traffic sensors...",
      trafficStatus: "unavailable",
      trafficProvider: "Unconfigured (Requires commercial sensor telemetry)",
      updatedAgo: "Loading...",
      fetchedAt: null,
      observedAt: null,
      availability: "partial",
      provider: "Open-Meteo",
    },
    nearbyInsights: [],
    routes: [],
    factorWeights: DEFAULT_SAFETY_FACTOR_WEIGHTS,
    dataQuality: {
      availability: "available",
      missingSources: [],
      limitations: [
        "Historical records reflect metropolitan/district aggregate resolution (NCRB).",
        "Community reports depend on commuter participation.",
      ],
      lastAssessedAt: new Date().toISOString(),
    },
    userLocation: {
      name: DEFAULT_ASSESSMENT_LOCATION.name,
      coordinates: {
        lat: DEFAULT_ASSESSMENT_LOCATION.lat,
        lng: DEFAULT_ASSESSMENT_LOCATION.lng,
      },
    },
    mapFeatures: {
      markers: [],
      heatPoints: [],
      safeZonesCount: 0,
      incidentCount: 0,
      lightingIssueCount: 0,
      transitStopCount: 0,
    },
  });

  const activeRouteContextRef = useRef<{
    routeId: string;
    routeLabel: string;
    routeGeometry: [number, number][];
  } | null>(null);

  // Load live safety data from server function with authoritative location and concurrency guards
  const loadData = useCallback(
    async (
      targetLocation: AssessmentLocation = assessmentLocationRef.current,
      filter: TimeFilterOption = timeFilter,
      isBackgroundRefresh = false,
      radius: 1 | 3 | 5 = nearbyRadiusKmRef.current,
      routeContext: {
        routeId: string;
        routeLabel: string;
        routeGeometry: [number, number][];
      } | null = activeRouteContextRef.current,
    ): Promise<boolean> => {
      // Abort any active in-flight request to prevent race conditions & stale overwrite
      if (activeAbortControllerRef.current) {
        activeAbortControllerRef.current.abort();
        activeAbortControllerRef.current = null;
      }
      const controller = new AbortController();
      activeAbortControllerRef.current = controller;

      // Increment request sequence for every invocation
      const currentSeq = ++assessmentRequestSeqRef.current;

      if (!isBackgroundRefresh) {
        setIsLoading(true);
        setError(null);
      } else {
        setIsRefreshing(true);
      }

      // If switching to a new location, clear outdated results so they are not shown under new location's label
      const isNewLocation =
        Math.abs(lastCompletedLocationRef.current.lat - targetLocation.lat) > 0.001 ||
        Math.abs(lastCompletedLocationRef.current.lng - targetLocation.lng) > 0.001;

      if (isNewLocation && !isBackgroundRefresh) {
        setData((prev) => ({
          ...prev,
          areaAssessment: {
            ...prev.areaAssessment,
            locationName: targetLocation.name,
            latitude: targetLocation.lat,
            longitude: targetLocation.lng,
            score: null,
            status: "Data Insufficient",
            supportingText: `Evaluating real-time safety telemetry for ${targetLocation.name}...`,
            updatedAgo: "Updating...",
          },
          nearbyInsights: [],
          mapFeatures: {
            markers: [],
            heatPoints: [],
            safeZonesCount: 0,
            incidentCount: 0,
            lightingIssueCount: 0,
            transitStopCount: 0,
          },
        }));
      }

      try {
        const rawGeom = routeContext?.routeGeometry;
        const compactGeom =
          rawGeom && rawGeom.length > 120
            ? rawGeom.filter(
                (_, idx) =>
                  idx === 0 ||
                  idx === rawGeom.length - 1 ||
                  idx % Math.ceil(rawGeom.length / 120) === 0,
              )
            : rawGeom;

        const queryPayload = {
          timeFilter: filter,
          areaName: targetLocation.name,
          lat: targetLocation.lat,
          lng: targetLocation.lng,
          radiusKm: radius,
          district: targetLocation.district,
          city: targetLocation.city,
          state: targetLocation.state,
          routeId: routeContext?.routeId,
          routeLabel: routeContext?.routeLabel,
          routeGeometry: compactGeom,
        };

        const res = await getSafetyIntelligenceData({ data: queryPayload });

        // Stale / Version check: reject if another request was triggered
        if (currentSeq !== assessmentRequestSeqRef.current) {
          return false;
        }

        // Response validation: ensure returned data matches requested location & route
        if (
          Math.abs(res.userLocation.coordinates.lat - targetLocation.lat) > 0.005 ||
          Math.abs(res.userLocation.coordinates.lng - targetLocation.lng) > 0.005
        ) {
          return false;
        }
        if (
          routeContext?.routeId &&
          res.analysisContext?.selectedRouteId &&
          res.analysisContext.selectedRouteId !== routeContext.routeId
        ) {
          return false;
        }

        setData((prev) => ({
          ...res,
          routes: res.routes && res.routes.length > 0 ? res.routes : prev.routes,
        }));
        setIsStale(false);
        setError(null);
        lastFetchedAtRef.current = Date.now();
        lastCompletedLocationRef.current = targetLocation;
        lastSuccessfulRadiusRef.current = radius;
        if (res.currentConditions) {
          syncWeatherFromSafetyIntelligence(
            res.currentConditions,
            targetLocation.lat,
            targetLocation.lng,
          );
        }
        if (res.routes && res.routes.length > 0) {
          setActiveRouteId((prev) => (prev ? prev : res.routes[0].id));
        }
        return true;
      } catch (err: unknown) {
        // Distinguish request cancellation from actual service failure
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return false;
        }
        if (currentSeq !== assessmentRequestSeqRef.current) return false;

        const rawMsg = err instanceof Error ? err.message : String(err);
        const isContentTypeInvariant =
          rawMsg.toLowerCase().includes("content-type") ||
          rawMsg.toLowerCase().includes("unexpected token");
        const userMessage = isContentTypeInvariant
          ? "Could not load nearby intelligence due to an invalid server response. Please try again."
          : rawMsg || "Could not load nearby intelligence. Please try again.";
        console.warn("Safety intelligence fetch notice:", rawMsg);

        if (isBackgroundRefresh) {
          // In background refresh, mark data as stale without disturbing the user with repetitive error toasts
          setIsStale(true);
        } else {
          setError(userMessage);
          toast.error("Could not load nearby intelligence. Please try again.");
        }
        return false;
      } finally {
        if (currentSeq === assessmentRequestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
          if (activeAbortControllerRef.current === controller) {
            activeAbortControllerRef.current = null;
          }
        }
      }
    },
    [timeFilter, syncWeatherFromSafetyIntelligence],
  );

  // Sync external sharedLocation updates (e.g. from global header GPS button)
  useEffect(() => {
    const moved =
      Math.abs(assessmentLocationRef.current.lat - sharedLocation.lat) > 0.001 ||
      Math.abs(assessmentLocationRef.current.lng - sharedLocation.lng) > 0.001;
    if (moved) {
      const nextLoc: AssessmentLocation = {
        name: sharedLocation.displayName,
        lat: sharedLocation.lat,
        lng: sharedLocation.lng,
        district: sharedLocation.district,
        city: sharedLocation.city,
        state: sharedLocation.state,
      };
      if (sharedLocation.source === "gps") {
        setDeviceGpsCoords({ lat: sharedLocation.lat, lng: sharedLocation.lng });
      }
      setAssessmentLocation(nextLoc);
      void loadData(nextLoc, timeFilter, false);
    }
  }, [sharedLocation, loadData, timeFilter]);

  // Initial fetch using authoritative assessment location
  useEffect(() => {
    loadData(assessmentLocationRef.current, timeFilter, false);
  }, [loadData, timeFilter]);

  // Real-time Refresh: Page Visibility and 5-minute Polling using authoritative location
  useEffect(() => {
    const POLL_MS = 5 * 60 * 1000;
    // 1. Visibility listener: pause when tab hidden; immediate refresh on resume if stale
    const handleVisibilityChange = () => {
      const isVisible = !document.hidden;
      isPageVisibleRef.current = isVisible;
      if (isVisible && Date.now() - lastFetchedAtRef.current > POLL_MS) {
        loadData(assessmentLocationRef.current, timeFilter, true);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    // 2. 5-minute polling interval while page is active using authoritative location
    const intervalId = setInterval(() => {
      if (isPageVisibleRef.current) {
        loadData(assessmentLocationRef.current, timeFilter, true);
      }
    }, POLL_MS);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearInterval(intervalId);
    };
  }, [timeFilter, loadData]);

  // Stage 2: Reported Safety News Incidents
  const [reportedIncidents, setReportedIncidents] = useState<ReportedIncidentMapItem[]>([]);
  const [selectedReportedIncidentId, setSelectedReportedIncidentId] = useState<string | null>(null);
  const [newsCategoryFilter, setNewsCategoryFilter] = useState("ALL");
  const [newsRecencyFilter, setNewsRecencyFilter] = useState<"ALL" | "RECENT_30" | "RECENT_90">(
    "RECENT_90",
  );
  const [isReportedLoading, setIsReportedLoading] = useState(false);
  const [journeyResult, setJourneyResult] = useState<any>(null);

  const loadReportedIncidents = useCallback(async () => {
    try {
      setIsReportedLoading(true);
      const maxAgeDays =
        newsRecencyFilter === "RECENT_30" ? 30 : newsRecencyFilter === "RECENT_90" ? 90 : 0;
      const items = await getReportedIncidentsForMap({
        data: {
          category: newsCategoryFilter !== "ALL" ? newsCategoryFilter : undefined,
          maxAgeDays,
        },
      });
      setReportedIncidents(items || []);
    } catch (err: any) {
      console.warn("Notice: Failed to fetch reported map incidents:", err?.message || err);
    } finally {
      setIsReportedLoading(false);
    }
  }, [newsCategoryFilter, newsRecencyFilter]);

  useEffect(() => {
    loadReportedIncidents();
  }, [loadReportedIncidents]);

  const localityIncidents = useMemo(
    () => reportedIncidents.filter((i) => i.precision === "LOCALITY" || i.precision === "UNKNOWN"),
    [reportedIncidents],
  );

  const regionalAdvisories = useMemo(
    () =>
      reportedIncidents.filter(
        (i) => i.precision === "CITY" || i.precision === "DISTRICT" || i.precision === "STATE",
      ),
    [reportedIncidents],
  );

  // Handle browser geolocation detection via centralized LocationWeatherContext
  const handleDetectLocation = async () => {
    const detected = await detectGpsLocation();
    if (!detected) return;
    const gpsLocation: AssessmentLocation = {
      name: detected.displayName,
      lat: detected.lat,
      lng: detected.lng,
      city: detected.city,
      district: detected.district,
      state: detected.state,
    };
    setDeviceGpsCoords({ lat: detected.lat, lng: detected.lng });
    setAssessmentLocation(gpsLocation);
    await loadData(gpsLocation, timeFilter, false);
  };

  // Time filter switching handler with live server evaluation
  const handleTimeFilterChange = async (filter: TimeFilterOption) => {
    setTimeFilter(filter);
    if (filter === "Current Location") {
      handleDetectLocation();
      return;
    }
    await loadData(assessmentLocationRef.current, filter, false);
    if (filter === "Day") {
      toast.success("Loaded daytime safety intelligence profile");
    } else if (filter === "Night") {
      toast.info("Loaded night-time safety intelligence profile with temporal risk multiplier");
    } else if (filter === "Week") {
      toast.info("Loaded 7-day safety intelligence rolling trends");
    } else {
      toast.success("Loaded safety intelligence profile");
    }
  };

  // Safe Route Calculation Handler with Race-Condition Guard & Stage 3 Advisory Integration
  const [mapPickingTarget, setMapPickingTarget] = useState<"from" | "to" | null>(null);
  const [mapPickedLocation, setMapPickedLocation] = useState<{
    target: "from" | "to";
    candidate: PlaceCandidate;
  } | null>(null);

  const handleStartMapPick = (target: "from" | "to") => {
    setMapPickingTarget(target);
    toast.info(`Click anywhere on the map to set ${target === "from" ? "Origin" : "Destination"}`);
  };

  const handleCancelMapPick = () => {
    setMapPickingTarget(null);
  };

  const handlePickMapLocation = async (
    target: "from" | "to",
    coords: { lat: number; lng: number },
  ) => {
    setMapPickingTarget(null);
    try {
      const resolved = await reverseGeocodePlace({ data: coords });
      if (resolved) {
        setMapPickedLocation({ target, candidate: resolved });
        toast.success(
          `Selected ${target === "from" ? "Origin" : "Destination"} on map: ${resolved.name || "Custom point"}`,
        );
      }
    } catch (err) {
      console.warn("Map pick reverse geocode notice:", err);
      setMapPickedLocation({
        target,
        candidate: {
          name: "Map Location",
          displayName: `[Map Selected] Location (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`,
          lat: coords.lat,
          lng: coords.lng,
          type: "map_pin",
          isMapSelected: true,
        },
      });
    }
  };

  const handlePlanRoute = async ({
    from,
    to,
    mode,
    fromCoords,
    toCoords,
  }: {
    from: string;
    to: string;
    mode: TravelMode;
    fromCoords?: { lat: number; lng: number };
    toCoords?: { lat: number; lng: number };
  }) => {
    // 1. Invalidate any in-flight route and bump sequence
    if (routeAbortControllerRef.current) {
      routeAbortControllerRef.current.abort();
    }
    const abortController = new AbortController();
    routeAbortControllerRef.current = abortController;

    const currentSeq = ++routeRequestSeqRef.current;
    const inputSnapshot = { from, to, mode, fromCoords, toCoords };
    activeRouteSnapshotRef.current = inputSnapshot;

    setIsPlanningRoute(true);
    // Explicitly invalidate previous route while calculating new route
    activeRouteContextRef.current = null;
    setActiveJourney(null);
    setData((prev) => ({ ...prev, routes: [], nearbyInsights: [] }));

    try {
      const res: any = await analyzeRouteSafetyWithXgboost({
        data: { from, to, travelMode: mode, fromCoords, toCoords },
      });
      if (res?.modelStatus) setXgbModelStatus(res.modelStatus);
      setRouteRecommendation(res?.recommendation);
      setRouteNotifications(Array.isArray(res?.notifications) ? res.notifications : []);
      setAiExplanation(null);

      // Stale / Concurrency check: verify sequence AND snapshot match
      if (
        currentSeq !== routeRequestSeqRef.current ||
        abortController.signal.aborted ||
        activeRouteSnapshotRef.current !== inputSnapshot
      ) {
        return;
      }

      if (res && res.routes && res.routes.length > 0) {
        setJourneyResult(res);
        const preferredId =
          (res as any).recommendedRouteId || (res as any).fastestRouteId || res.routes[0].id;

        const authoritativeJourney: ActiveJourneyResult = {
          requestId: (res as any).requestId || `req_${Date.now()}_${currentSeq}`,
          origin: {
            name: from,
            displayName: (res as any).resolvedFrom?.displayName || from,
            lat:
              (res as any).resolvedFrom?.lat ||
              fromCoords?.lat ||
              (res.routes[0].geometry ? res.routes[0].geometry[0][1] : 22.57),
            lng:
              (res as any).resolvedFrom?.lng ||
              fromCoords?.lng ||
              (res.routes[0].geometry ? res.routes[0].geometry[0][0] : 88.36),
          },
          destination: {
            name: to,
            displayName: (res as any).resolvedTo?.displayName || to,
            lat:
              (res as any).resolvedTo?.lat ||
              toCoords?.lat ||
              (res.routes[0].geometry
                ? res.routes[0].geometry[res.routes[0].geometry.length - 1][1]
                : 22.55),
            lng:
              (res as any).resolvedTo?.lng ||
              toCoords?.lng ||
              (res.routes[0].geometry
                ? res.routes[0].geometry[res.routes[0].geometry.length - 1][0]
                : 88.35),
          },
          travelMode: mode,
          routes: res.routes as RouteOption[],
          activeRouteId: preferredId,
          fastestRouteId: (res as any).fastestRouteId || res.routes[0].id,
          recommendedRouteId: preferredId,
          tradeoffExplanation: (res as any).tradeoffExplanation,
          regionalAdvisories: (res as any).regionalAdvisories,
          incidentServiceStatus: (res as any).incidentServiceStatus,
          incidentServiceNotice: (res as any).incidentServiceNotice,
          calculatedAt: new Date().toISOString(),
        };

        setActiveJourney(authoritativeJourney);
        setData((prev) => ({
          ...prev,
          routes: res.routes as RouteOption[],
          analysisContext: prev.analysisContext
            ? {
                ...prev.analysisContext,
                selectedRouteId: preferredId,
                selectedRouteGeometry: res.routes[0]?.geometry || null,
              }
            : undefined,
        }));
        setActiveRouteId(preferredId);

        // Update authoritative assessment location to origin & active route corridor
        const preferredRoute =
          (res.routes as RouteOption[]).find((r) => r.id === preferredId) || res.routes[0];
        const nextRouteContext =
          preferredRoute?.geometry && preferredRoute.geometry.length >= 2
            ? {
                routeId: preferredId,
                routeLabel: `${from} → ${to}`,
                routeGeometry: preferredRoute.geometry,
              }
            : null;
        activeRouteContextRef.current = nextRouteContext;

        const originLocation: AssessmentLocation = {
          name: authoritativeJourney.origin.displayName,
          lat: authoritativeJourney.origin.lat,
          lng: authoritativeJourney.origin.lng,
        };
        setAssessmentLocation(originLocation);
        setManualLocation({
          lat: originLocation.lat,
          lng: originLocation.lng,
          displayName: originLocation.name,
        });

        // Trigger area evaluation and nearby insights along the entire selected route corridor
        loadData(
          originLocation,
          timeFilter,
          false,
          nearbyRadiusKmRef.current,
          nextRouteContext,
        );

        toast.success(
          `Found ${res.routes.length} real route alternative(s) for ${mode}. ${(res as any).tradeoffExplanation || ""}`,
        );
      } else {
        if (
          currentSeq !== routeRequestSeqRef.current ||
          activeRouteSnapshotRef.current !== inputSnapshot
        ) {
          return;
        }
        setActiveJourney(null);
        setJourneyResult(res);
        setData((prev) => ({ ...prev, routes: [] }));
        const explanation =
          res?.tradeoffExplanation || "No navigable routes found for the given locations.";
        if (res?.transitUnavailable) {
          toast.warning(explanation);
        } else {
          toast.error(explanation);
        }
      }
    } catch (err: unknown) {
      if (
        currentSeq !== routeRequestSeqRef.current ||
        activeRouteSnapshotRef.current !== inputSnapshot
      ) {
        return;
      }
      setActiveJourney(null);
      setData((prev) => ({ ...prev, routes: [] }));
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg || "Failed to calculate route safety");
    } finally {
      if (currentSeq === routeRequestSeqRef.current) {
        setIsPlanningRoute(false);
      }
    }
  };

  const handleSelectInsight = useCallback((insight: NearbyInsight) => {
    const hasCoords =
      insight.coordinates &&
      typeof insight.coordinates.lat === "number" &&
      typeof insight.coordinates.lng === "number" &&
      !isNaN(insight.coordinates.lat) &&
      !isNaN(insight.coordinates.lng);
    const hasBbox = Array.isArray(insight.bbox) && insight.bbox.length === 4;

    if (!hasCoords && !hasBbox) {
      toast.warning(
        `Specific map coordinates unavailable for "${insight.title}". The report reflects an approximate locality or regional advisory.`,
      );
      return;
    }

    setFocusedMapFeature({
      id: insight.id,
      type: insight.category,
      coords: hasCoords ? insight.coordinates! : undefined,
      bbox: hasBbox ? insight.bbox! : null,
      title: insight.title,
    });

    if (insight.sourceType === "NEWS") {
      setSelectedReportedIncidentId(insight.id);
    }

    toast.info(`Focused on "${insight.title}" on map`);
  }, []);

  const handleRadiusChange = useCallback(
    async (radius: 1 | 3 | 5) => {
      setNearbyRadiusKm(radius);
      nearbyRadiusKmRef.current = radius;
      const success = await loadData(assessmentLocationRef.current, timeFilter, false, radius);
      if (success) {
        toast.info(`Updated nearby search radius to ${radius} km`);
      }
    },
    [loadData, timeFilter],
  );

  const handleViewAll = useCallback((category?: InsightCategoryFilter) => {
    setNearbyModalCategory(category || "all");
    setIsNearbyModalOpen(true);
  }, []);

  const handleGetDirections = useCallback(
    (destination: string, coords?: { lat: number; lng: number }) => {
      setExternalDestination({ name: destination, lat: coords?.lat, lng: coords?.lng });
      toast.success(`Destination set to "${destination}". Please review route options below.`);
      if (routePlannerRef.current) {
        routePlannerRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    },
    [],
  );

  return (
    <div className="space-y-6 pb-12">
      {/* 1. Page Title & Time Filters Row */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="font-serif text-2xl md:text-3xl lg:text-[32px] font-bold text-[#54204E] tracking-tight">
              Safety Intelligence
            </h2>

            {/* Data Quality & Methodology Pill */}
            <button
              onClick={() => setShowDataQualityModal(true)}
              className={`flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-tight transition cursor-pointer ${
                data.dataQuality.availability === "available"
                  ? "bg-[#E8F8F0] text-[#26B875] border border-[#C6EFD9] hover:bg-[#D4F4E4]"
                  : data.dataQuality.availability === "partial"
                    ? "bg-[#FEF7EA] text-[#D97706] border border-[#FDE68A] hover:bg-[#FDF0D5]"
                    : "bg-[#FDECEE] text-[#F35B63] border border-[#FAD4D8] hover:bg-[#FCD8DC]"
              }`}
            >
              {data.dataQuality.availability === "available" ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <Info className="h-3 w-3" />
              )}
              <span>{data.dataQuality.availability}</span>
            </button>
          </div>

          <p className="text-xs md:text-sm text-[#817180] mt-1 leading-normal">
            Understand your surroundings with real-time data, community insights and AI-powered
            safety analysis.
          </p>
        </div>

        {/* Right Toolbar Controls: Geolocation button + Time Filters */}
        <div className="flex flex-wrap items-center gap-2 self-start lg:self-center shrink-0">
          <button
            onClick={handleDetectLocation}
            title="Detect GPS Location"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-[#6E2D62] border border-[#F0E4E9] hover:bg-[#FDF4F7] shadow-xs cursor-pointer transition"
          >
            <Compass className="h-3.5 w-3.5 text-[#6E2D62]" />
            <span>Detect GPS</span>
          </button>

          <button
            onClick={() => {
              loadData(assessmentLocationRef.current, timeFilter, false);
            }}
            title="Refresh Data"
            disabled={isRefreshing}
            className="p-1.5 rounded-full border border-[#F0E4E9] bg-white text-[#6E2D62] hover:bg-[#FDF4F7] shadow-xs cursor-pointer transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
          </button>

          {/* Time Filters Group */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {(["Current Location", "Day", "Night", "Week", "Custom"] as TimeFilterOption[]).map(
              (opt) => {
                const isActive = timeFilter === opt;
                return (
                  <button
                    key={opt}
                    onClick={() => handleTimeFilterChange(opt)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      isActive
                        ? "bg-[#6E2D62] text-white shadow-xs"
                        : "bg-white text-[#6E2D62] border border-[#F0E4E9] hover:bg-[#FDF4F7]"
                    }`}
                  >
                    {opt}
                  </button>
                );
              },
            )}
          </div>
        </div>
      </div>

      {/* Error Banner with Retry */}
      {error && (
        <div className="bg-[#FEF2F2] border border-[#FCA5A5] rounded-2xl p-4 flex items-center justify-between text-xs text-[#991B1B]">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => loadData(assessmentLocationRef.current, timeFilter, false)}
            className="font-bold underline hover:text-[#7F1D1D] ml-3 cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      )}

      {/* 2. Top Summary Cards (Row of 3 cards) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        <AreaSafetyAssessmentCard
          data={data.areaAssessment}
          isStale={isStale}
          isRefreshing={isRefreshing}
          onInfoClick={() => setShowDataQualityModal(true)}
        />
        <KeyInsightsCard
          insights={data.keyInsights}
          onInsightClick={(insight) => toast.info(`Inspecting: ${insight.title}`)}
        />
        <CurrentConditionsCard data={data.currentConditions} />
      </div>

      {/* 3. Main Center Row: Safety Map (Left ~68%) + Nearby Insights (Right ~32%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8">
          <SafetyMap
            activeRouteId={activeRouteId}
            onSelectRoute={(id) => setActiveRouteId(id)}
            mapFeatures={data.mapFeatures}
            routes={activeJourney?.routes || data.routes}
            activeJourney={activeJourney}
            selectedEndpoints={selectedEndpoints}
            userLocation={{
              name: assessmentLocation.name,
              coordinates: { lat: assessmentLocation.lat, lng: assessmentLocation.lng },
              isGps:
                sharedLocation.source === "gps" &&
                Math.abs(sharedLocation.lat - assessmentLocation.lat) < 0.001 &&
                Math.abs(sharedLocation.lng - assessmentLocation.lng) < 0.001,
            }}
            reportedIncidents={localityIncidents}
            selectedReportedIncidentId={selectedReportedIncidentId || undefined}
            onSelectReportedIncident={(id) => setSelectedReportedIncidentId(id)}
            mapPickingTarget={mapPickingTarget}
            onCancelMapPick={handleCancelMapPick}
            onPickMapLocation={handlePickMapLocation}
            nearbyRadiusKm={nearbyRadiusKm}
            focusedFeature={focusedMapFeature}
            sourceHealth={data.sourceHealth}
          />
        </div>
        <div className="lg:col-span-4">
          <NearbyInsightsPanel
            insights={data.nearbyInsights}
            locationName={assessmentLocation.name}
            routeLabel={
              activeRouteContextRef.current?.routeLabel ||
              data.analysisContext?.selectedRouteLabel ||
              undefined
            }
            lastUpdatedAt={lastFetchedAtRef.current}
            radiusKm={nearbyRadiusKm}
            onRadiusChange={handleRadiusChange}
            onSelectInsight={handleSelectInsight}
            onViewAll={handleViewAll}
            onGetDirections={handleGetDirections}
            onRefresh={() => loadData(assessmentLocationRef.current, timeFilter, true)}
            isRefreshing={isRefreshing}
            isLoading={isLoading}
            error={error}
            onRetry={() =>
              loadData(assessmentLocationRef.current, timeFilter, false, nearbyRadiusKmRef.current)
            }
            isStale={isStale}
            staleMetadata={
              isStale || (error && data.nearbyInsights.length > 0)
                ? {
                    locationName: lastCompletedLocationRef.current.name,
                    radiusKm: lastSuccessfulRadiusRef.current,
                    timestamp: lastFetchedAtRef.current,
                  }
                : null
            }
            sourceHealth={data.sourceHealth}
          />
        </div>
      </div>

      {/* 3B. Reported News Intelligence: Confirmed & Reviewed Safety Reports */}
      <div className="bg-[#FFFEFD] rounded-[22px] border border-[#F0E4E9] shadow-[0_4px_20px_-4px_rgba(110,45,98,0.05)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0E4E9] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-purple-50 text-[#6E2D62] flex items-center justify-center border border-purple-200">
              <Newspaper className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-serif font-bold text-sm text-[#54204E]">
                  Verified Safety News Reporting
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E8F8F0] text-[#26B875] border border-[#C6EFD9]">
                  {reportedIncidents.length} Confirmed
                </span>
                {localityIncidents.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-[#6E2D62] border border-purple-200">
                    {localityIncidents.length} on Map
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#817180] mt-0.5">
                Incidents extracted from verified press coverage, independently geocoded and
                confirmed by administrators.
              </p>
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={newsCategoryFilter}
              onChange={(e) => setNewsCategoryFilter(e.target.value)}
              className="text-xs bg-white border border-[#F0E4E9] rounded-xl px-2.5 py-1.5 font-medium text-[#54204E] focus:outline-hidden focus:ring-1 focus:ring-[#6E2D62]"
            >
              <option value="ALL">All Categories</option>
              <option value="SEXUAL_ASSAULT">Sexual Assault</option>
              <option value="HARASSMENT_STALKING">Harassment &amp; Stalking</option>
              <option value="DOMESTIC_DOWRY">Domestic &amp; Dowry</option>
              <option value="KIDNAPPING_TRAFFICKING">Kidnapping &amp; Trafficking</option>
              <option value="HOMICIDE_VIOLENCE">Homicide &amp; Violence</option>
              <option value="CYBER_HARASSMENT">Cyber Harassment</option>
              <option value="OTHER">Other Incidents</option>
            </select>

            <div className="flex items-center gap-1 bg-[#FAF5F2] p-0.5 rounded-xl border border-[#F0E4E9]">
              {(
                [
                  { id: "RECENT_30", label: "Last 30 Days" },
                  { id: "RECENT_90", label: "Last 90 Days" },
                  { id: "ALL", label: "All Time" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setNewsRecencyFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    newsRecencyFilter === f.id
                      ? "bg-[#6E2D62] text-white shadow-xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => loadReportedIncidents()}
              disabled={isReportedLoading}
              className="p-1.5 rounded-xl border border-[#F0E4E9] bg-white text-[#6E2D62] hover:bg-[#FDF4F7] cursor-pointer disabled:opacity-50"
              title="Refresh News Incidents"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isReportedLoading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Regional Broad Advisories (City / District / State) */}
        {regionalAdvisories.length > 0 && (
          <div className="p-3 bg-blue-50/60 rounded-xl border border-blue-200 text-xs space-y-2">
            <div className="flex items-center gap-2 text-blue-900 font-bold">
              <Info className="h-4 w-4 text-blue-700 shrink-0" />
              <span>Regional City-Wide Advisories (Not pinned to specific street locations):</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {regionalAdvisories.map((adv) => (
                <div
                  key={adv.id}
                  className="bg-white p-2.5 rounded-lg border border-blue-100 text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-[#6E2D62] uppercase text-[9px] px-1.5 py-0.2 bg-purple-50 rounded-md">
                      {adv.categoryLabel}
                    </span>
                    <span className="text-gray-400 text-[10px]">
                      {adv.incidentDateStart
                        ? `Occurred ${new Date(adv.incidentDateStart).toLocaleDateString()}`
                        : `Published ${new Date(adv.articlePublishedAt).toLocaleDateString()}`}
                    </span>
                  </div>
                  <p className="text-gray-800 font-medium line-clamp-2">{adv.summary}</p>
                  <div className="flex items-center justify-between pt-1 border-t border-gray-100 text-[10px]">
                    <span className="text-blue-800 font-semibold">
                      {adv.displayLocation} (City-wide notification)
                    </span>
                    <a
                      href={adv.primarySourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#6E2D62] hover:underline flex items-center gap-0.5 font-bold"
                    >
                      <span>{adv.primarySourceName}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Locality Incident Grid */}
        {localityIncidents.length === 0 ? (
          <div className="p-6 text-center text-xs text-gray-500 bg-[#FAF5F2] rounded-xl border border-[#F0E4E9]">
            <p>
              No verified locality-level incidents found for the selected category and timeframe.
            </p>
            <p className="text-[11px] text-gray-400 mt-1">
              Administrators review and confirm new reported incidents as articles are ingested.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {localityIncidents.map((inc) => {
              const isSelected = selectedReportedIncidentId === inc.id;
              return (
                <div
                  key={inc.id}
                  onClick={() => {
                    setSelectedReportedIncidentId(inc.id);
                    toast.info(`Focused map on: ${inc.displayLocation}`);
                  }}
                  className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                    isSelected
                      ? "bg-purple-50/70 border-[#6E2D62] shadow-sm ring-1 ring-[#6E2D62]"
                      : "bg-white border-[#F0E4E9] hover:border-[#6E2D62]/40"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-purple-50 text-[#6E2D62] border border-purple-200">
                        {inc.categoryLabel}
                      </span>
                      <span className="text-[10px] text-gray-400">
                        {inc.incidentDateStart
                          ? new Date(inc.incidentDateStart).toLocaleDateString()
                          : `Pub. ${new Date(inc.articlePublishedAt).toLocaleDateString()}`}
                      </span>
                    </div>

                    <h4 className="font-bold text-xs text-[#54204E] line-clamp-2 leading-snug">
                      {inc.summary}
                    </h4>

                    <div className="flex items-center gap-1 text-[11px] text-[#817180]">
                      <MapPin className="h-3 w-3 text-[#6E2D62] shrink-0" />
                      <span className="font-medium truncate">{inc.displayLocation}</span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-[10px]">
                    <span className="text-gray-500 font-medium">
                      Source: {inc.primarySourceName}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedReportedIncidentId(inc.id);
                        toast.info(`Inspecting ${inc.displayLocation} on map`);
                      }}
                      className="font-bold text-[#6E2D62] hover:underline flex items-center gap-0.5"
                    >
                      <span>Locate</span>
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Legal & Safety Disclosure */}
        <div className="p-3 bg-[#FAF5F2] rounded-xl border border-[#F0E4E9] text-[10px] text-gray-600 leading-relaxed flex items-start gap-2">
          <Info className="h-3.5 w-3.5 text-[#6E2D62] shrink-0 mt-0.5" />
          <span>
            <strong>Safety &amp; Legal Notice:</strong> News reporting provides incomplete coverage
            and an absence of reports does not establish safety. Reports reflect official
            allegations or news reporting under administrative review, not judicial convictions. All
            coordinates indicate confirmed approximate localities, not exact crime scenes.
          </span>
        </div>
      </div>

      {/* 4. Plan A Safer Route Card (Full Width) */}
      <div ref={routePlannerRef}>
        <RoutePlanner
          initialFrom=""
          initialTo=""
          externalDestination={externalDestination}
          defaultOrigin={{
            name: assessmentLocation.name,
            lat: assessmentLocation.lat,
            lng: assessmentLocation.lng,
          }}
          onPlanRoute={handlePlanRoute}
          isLoading={isPlanningRoute}
          onStartMapPick={handleStartMapPick}
          mapPickingTarget={mapPickingTarget}
          mapPickedLocation={mapPickedLocation}
          onInvalidateRoute={handleInvalidateRoute}
          onEndpointsChange={setSelectedEndpoints}
        />
      </div>

      {/* 5. Bottom Row: Route Comparison (Left ~68%) + Factors Affecting Safety Score (Right ~32%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-4">
          {/* XGBoost Model Status, Route Notifications & OpenRouter Explanation Bar */}
          <div className="bg-white rounded-3xl p-5 border border-[#6D2E5B]/10 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#6D2E5B]" />
                <span className="text-xs font-bold text-[#54204E]">
                  XGBoost Route Risk Engine
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    xgbModelStatus?.model_available
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-amber-50 text-amber-800 border border-amber-200"
                  }`}
                >
                  {xgbModelStatus?.model_available
                    ? `Model ${xgbModelStatus.model_version}`
                    : "Awaiting Verified Dataset"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#6D2E5B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={routeAlertsEnabled}
                    onChange={(e) => setRouteAlertsEnabled(e.target.checked)}
                    className="rounded border-[#6D2E5B]/30"
                  />
                  Safety Alerts
                </label>
                {(activeJourney?.routes || data.routes).length > 0 && (
                  <button
                    type="button"
                    disabled={isExplainingRoute}
                    onClick={async () => {
                      const currentRoutes = activeJourney?.routes || data.routes;
                      setIsExplainingRoute(true);
                      try {
                        const explained = await explainRouteAnalysis({
                          data: {
                            origin: activeJourney?.origin?.name || assessmentLocation.name,
                            destination: activeJourney?.destination?.name || "Destination",
                            modelAvailable: Boolean(xgbModelStatus?.model_available),
                            modelVersion: xgbModelStatus?.model_version || null,
                            recommendation: routeRecommendation,
                            routes: currentRoutes.map((r: any) => ({
                              name: r.title || r.id,
                              distanceKm: Number(r.distanceKm || 0),
                              durationMinutes: Number(r.durationMin || r.durationMinutes || 0),
                              matchedIncidentCount: Array.isArray(r.matchedIncidents)
                                ? r.matchedIncidents.length
                                : 0,
                              riskStatus: r.badgeLabel || "Contextual",
                              dataCoverage:
                                xgbModelStatus?.model_available
                                  ? "XGBoost + Verified Incidents"
                                  : "Verified Incidents & Context",
                            })),
                          },
                        });
                        setAiExplanation(explained);
                      } catch (err: any) {
                        toast.error(err?.message || "Failed to generate route explanation.");
                      } finally {
                        setIsExplainingRoute(false);
                      }
                    }}
                    className="px-3 py-1 rounded-xl text-[11px] font-bold bg-[#F7E6EC] text-[#54204E] hover:bg-[#efd4de] disabled:opacity-50 transition cursor-pointer"
                  >
                    {isExplainingRoute ? "Explaining..." : "Explain Routes (AI)"}
                  </button>
                )}
              </div>
            </div>

            <p className="text-xs text-[#6D2E5B]/80">
              {xgbModelStatus?.message ||
                "Machine-learning predictions are currently unavailable. Route information is based on available incident records and contextual indicators."}
            </p>

            {routeRecommendation && (
              <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 font-medium">
                {routeRecommendation}
              </div>
            )}

            {routeAlertsEnabled && routeNotifications.length > 0 && (
              <div className="space-y-2">
                {routeNotifications.map((n, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-2xl bg-amber-50/80 border border-amber-200 text-xs text-amber-950"
                  >
                    <div className="font-bold">{n.title}</div>
                    <div>{n.message}</div>
                    {(n.sourceInfo || n.incidentDate) && (
                      <div className="text-[10px] text-amber-800 mt-1">
                        Source: {n.sourceInfo || "Verified Record"}
                        {n.incidentDate ? ` • Date: ${n.incidentDate}` : ""}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {aiExplanation && (
              <div className="p-3.5 rounded-2xl bg-[#FFF9F6] border border-[#6D2E5B]/15 text-xs text-[#302139] space-y-1 whitespace-pre-wrap">
                <div className="font-bold text-[#54204E] flex items-center justify-between">
                  <span>Route Safety Explanation</span>
                  <span className="text-[10px] text-[#817180] font-normal">
                    {aiExplanation.provider === "openrouter"
                      ? `OpenRouter (${aiExplanation.model || "openrouter/free"})`
                      : "Deterministic Backend Summary"}
                  </span>
                </div>
                <p>{aiExplanation.explanation}</p>
              </div>
            )}
          </div>

          <RouteComparisonCards
            routes={activeJourney?.routes || data.routes}
            activeRouteId={activeRouteId}
            onSelectRoute={(id) => {
              setActiveRouteId(id);
              const selected = (activeJourney?.routes || data.routes).find((r) => r.id === id);
              if (selected?.geometry && selected.geometry.length >= 2) {
                const label =
                  activeJourney?.origin && activeJourney?.destination
                    ? `${activeJourney.origin.name} → ${activeJourney.destination.name}`
                    : assessmentLocationRef.current.name;
                const nextCtx = {
                  routeId: id,
                  routeLabel: label,
                  routeGeometry: selected.geometry,
                };
                activeRouteContextRef.current = nextCtx;
                void loadData(
                  assessmentLocationRef.current,
                  timeFilter,
                  false,
                  nearbyRadiusKmRef.current,
                  nextCtx,
                );
              }
              toast.success(`Selected ${selected?.title || id}`);
            }}
            onSelectIncident={(id) => {
              setSelectedReportedIncidentId(id);
              toast.info(`Focused on incident report #${id.slice(0, 8)} on map`);
            }}
            selectedIncidentId={selectedReportedIncidentId}
            tradeoffExplanation={
              activeJourney?.tradeoffExplanation || journeyResult?.tradeoffExplanation
            }
            incidentServiceStatus={
              activeJourney?.incidentServiceStatus || journeyResult?.incidentServiceStatus
            }
            incidentServiceNotice={
              activeJourney?.incidentServiceNotice || journeyResult?.incidentServiceNotice
            }
          />
        </div>
        <div className="lg:col-span-4">
          <SafetyFactorsCard
            journey={activeJourney}
            activeRouteId={activeRouteId}
            environmentalConditions={data.currentConditions}
            isLoading={isPlanningRoute}
            isStale={isStale}
            routeError={error}
            onSelectIncident={(incidentId) => {
              setSelectedReportedIncidentId(incidentId);
              toast.info(`Focused on incident report #${incidentId.slice(0, 8)} on map`);
            }}
          />
        </div>
      </div>

      {/* 6. Data Quality, Provenance & Methodology Modal */}
      {showDataQualityModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-[#F0E4E9] shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#F0E4E9] pb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-[#6E2D62]" />
                <h4 className="font-serif font-bold text-lg text-[#54204E]">
                  Safety Intelligence Governance
                </h4>
              </div>
              <button
                onClick={() => setShowDataQualityModal(false)}
                className="p-1.5 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#302139]">
              <div className="bg-[#FAF5F2] p-3 rounded-xl space-y-1">
                <div className="font-bold text-[#54204E] flex items-center justify-between">
                  <span>Methodology Version</span>
                  <span className="font-mono text-[#8C4BB1]">
                    {data.areaAssessment.methodologyVersion}
                  </span>
                </div>
                <p className="text-[11px] text-[#817180]">
                  Multi-Factor Contextual Heuristic Score calibrated against municipal,
                  meteorological, and community indicators.
                </p>
              </div>

              <div>
                <h5 className="font-bold text-[#54204E] mb-1.5">Data Sources & Provenance</h5>
                <ul className="space-y-1.5 text-[11px] text-[#817180]">
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#26B875] font-bold">✓</span>
                    <span>
                      <strong className="text-[#302139]">Historical Crime:</strong> National Crime
                      Records Bureau (NCRB) Crime in India (CII) & Crime Against Women reports
                      (Metropolitan & District aggregates).
                    </span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#26B875] font-bold">✓</span>
                    <span>
                      <strong className="text-[#302139]">Community Network:</strong> SHEield
                      Community Safety Network with time-decay and dispute resolution weighting.
                    </span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#26B875] font-bold">✓</span>
                    <span>
                      <strong className="text-[#302139]">Weather & Environment:</strong> Open-Meteo
                      Global WMO Meteorological Observations.
                    </span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#26B875] font-bold">✓</span>
                    <span>
                      <strong className="text-[#302139]">Routing Engine:</strong> Open Source
                      Routing Machine (OSRM) with corridor safety heuristics.
                    </span>
                  </li>
                </ul>
              </div>

              {data.dataQuality.missingSources.length > 0 && (
                <div className="bg-[#FFFBEB] border border-[#FDE68A] p-2.5 rounded-xl text-[11px] text-[#92400E]">
                  <strong>Unavailable Sources:</strong>
                  <ul className="list-disc pl-4 mt-0.5 space-y-0.5">
                    {data.dataQuality.missingSources.map((ms, idx) => (
                      <li key={idx}>{ms}</li>
                    ))}
                  </ul>
                </div>
              )}

              {data.dataQuality.limitations.length > 0 && (
                <div>
                  <h5 className="font-bold text-[#54204E] mb-1">
                    Important Disclaimers & Limitations
                  </h5>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-[#817180]">
                    {data.dataQuality.limitations.map((lim, idx) => (
                      <li key={idx}>{lim}</li>
                    ))}
                    <li>
                      An explicit SOS emergency workflow triggers dispatch independently of this
                      score.
                    </li>
                  </ul>
                </div>
              )}
            </div>

            <button
              onClick={() => setShowDataQualityModal(false)}
              className="w-full bg-[#6E2D62] text-white py-2.5 rounded-xl text-xs font-semibold hover:bg-[#54204E] transition cursor-pointer"
            >
              I Understand
            </button>
          </div>
        </div>
      )}

      {/* 6. Historical Crime Intelligence — NCRB 2024 */}
      <NcrbHistoricalIntelligenceCard selectedLocationName={assessmentLocation.name} />

      {/* 7. All Nearby Insights Modal */}
      <NearbyInsightsModal
        isOpen={isNearbyModalOpen}
        onClose={() => setIsNearbyModalOpen(false)}
        insights={data.nearbyInsights}
        locationName={assessmentLocation.name}
        radiusKm={nearbyRadiusKm}
        initialCategory={nearbyModalCategory}
        onRadiusChange={handleRadiusChange}
        onSelectInsight={handleSelectInsight}
        onGetDirections={handleGetDirections}
        sourceHealth={data.sourceHealth}
      />
    </div>
  );
};
