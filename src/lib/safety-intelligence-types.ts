import { z } from "zod";
import type { MatchedRouteIncident } from "./route-incident-matcher.service.ts";

/**
 * Data availability status for Safety Intelligence features
 */
export type DataAvailability = "available" | "partial" | "unavailable";

export type TravelMode = "walking" | "bike" | "car" | "transit";

export type TimeFilterOption = "Current Location" | "Day" | "Night" | "Week" | "Custom";

export type MapLayer = "safety" | "heatmap" | "safezones" | "transport" | "lighting";

export interface PlaceCandidate {
  id?: string | number;
  name?: string;
  displayName: string;
  locality?: string;
  subdivision?: string;
  district?: string;
  state?: string;
  postcode?: string;
  lat: number;
  lng: number;
  type: string;
  importance?: number;
  isWestBengal?: boolean;
  isMapSelected?: boolean;
}

// ---------------------------------------------------------------------------
// 1. Core Data Contract Interfaces
// ---------------------------------------------------------------------------

export interface AreaSafetyData {
  score: number | null;
  maxScore: number;
  status:
    | "Very Safe"
    | "Moderate Safe"
    | "Caution Required"
    | "High Risk"
    | "Data Insufficient"
    | "Limited Evidence"
    | "Assessment Unavailable";
  statusColor: string;
  locationName: string;
  latitude: number | null;
  longitude: number | null;
  geographicLevel: "METROPOLITAN" | "DISTRICT" | "STATE" | "LOCAL" | null;
  supportingText: string;
  updatedAgo: string;
  calculatedAt: string | null;
  methodologyVersion: string;
  isDemonstration: boolean;
  assessmentMethod?: "RULE_BASED_EVIDENCE_INDEX" | "UNAVAILABLE" | "ML_INFERENCE";
  coveragePercentage?: number | null;
  formulaDescription?: string;
  limitations?: string[];
}

export interface KeyInsightItem {
  id: string;
  title: string;
  text: string;
  description: string;
  type: "positive" | "caution" | "transport" | "neutral";
  iconType: "trending-up" | "users" | "bus" | "alert-triangle" | "shield-alert" | "cloud-rain";
  category: string;
  severity: "LOW" | "MODERATE" | "HIGH" | "INFO" | "SAFE";
  source: string;
  observedAt: string | null;
  limitations?: string[];
  supportingFactors?: string[];
  confidence?: "HIGH" | "MODERATE" | "LOW";
  calculationMethod?: string;
  geographicCoverage?: string;
  dateRange?: string;
  matchedCount?: number;
}

export interface CurrentConditionData {
  temperature: number | null;
  conditionText: string;
  weatherCode: number | null;
  iconName:
    "sun" | "cloud-sun" | "cloud" | "cloud-rain" | "cloud-lightning" | "cloud-fog" | "offline";
  rainChance: string;
  rainProbability: number | null;
  forecastPeriod?: string;
  visibility: string;
  visibilityMeters: number | null;
  humidity?: number | null;
  windSpeedKmH?: number | null;
  traffic: string;
  trafficStatus: "available" | "unavailable";
  trafficProvider: string;
  updatedAgo: string;
  fetchedAt: string | null;
  observedAt: string | null;
  cacheStatus?: "LIVE" | "CACHED" | "STALE";
  isStale?: boolean;
  availability: DataAvailability;
  provider: string;
  limitations?: string[];
}

export interface NearbyInsight {
  id: string;
  title: string;
  location: string;
  distance: string;
  timeAgo: string;
  category:
    | "incident"
    | "lighting"
    | "transport"
    | "safe_zone"
    | "police"
    | "hospital"
    | "emergency"
    | "community";
  severity: "High Risk" | "Moderate" | "Good Activity" | "Always Active" | "Safe";
  badgeVariant: "red" | "amber" | "purple" | "green";
  verificationStatus:
    | "VERIFIED"
    | "UNDER_REVIEW"
    | "PENDING"
    | "RESOLVED"
    | "DISPUTED"
    | "EXTERNAL_UNVERIFIED";
  verificationCount: number;
  disputeCount: number;
  coordinates: { lat: number; lng: number } | null;
  createdAt: string;
  isResolved: boolean;

  // Real metadata fields (Stage 2/3 Integration)
  sourceType?: "NEWS" | "COMMUNITY" | "FACILITY" | "TRANSIT" | "OSM_OVERPASS";
  sourceName?: string;
  sourceUrl?: string | null;
  incidentDate?: string | null;
  publishedDate?: string | null;
  description?: string;
  precision?: "PRECISE" | "LOCALITY" | "REGIONAL";
  areaOverlap?: boolean;
  areaOverlapLabel?: string | null;
  distanceMeters?: number | null;
  facilityType?: string | null;
  operatingHours?: string | null;
  contactPhone?: string | null;
  canRoute?: boolean;
  bbox?: [number, number, number, number] | null;
}

export interface RouteOption {
  id: string;
  title: string;
  badgeLabel:
    | "Safest"
    | "Moderate"
    | "Higher Risk"
    | "Fastest"
    | "Fewer reported incidents"
    | "Incident info unavailable"
    | "Alternative";
  badgeVariant: "green" | "amber" | "red" | "neutral" | "gray";
  score?: number | null;
  distance: string;
  distanceMeters: number;
  duration: string;
  durationSeconds: number;
  factors: string[];
  strokeColor: string;
  strokeDash?: boolean;
  geometry?: [number, number][]; // [lng, lat] coordinates along path
  dataAvailability: DataAvailability;
  limitations: string[];

  // Stage 3 Explainable Routing & Advisory Fields
  isFastest?: boolean;
  timeDeltaSeconds?: number;
  timeDeltaFormatted?: string;
  distanceDeltaMeters?: number;
  distanceDeltaFormatted?: string;
  matchedIncidentsCount?: number;
  historicalIncidentsCount?: number;
  matchedAdvisories?: MatchedRouteIncident[];
  recommendationBadge?:
    "Fastest Baseline" | "Fewer Incidents" | "Recommended" | "Alternative" | "Navigation Only";
  recommendationReason?: string;
  advisorySummary?: string;
}

export interface AssessmentLocation {
  name: string;
  lat: number;
  lng: number;
  district?: string;
  city?: string;
  state?: string;
}

export const DEFAULT_ASSESSMENT_LOCATION: AssessmentLocation = {
  name: "Salt Lake, Sector V, Kolkata",
  lat: 22.5735,
  lng: 88.4331,
  district: "North 24 Parganas",
  state: "West Bengal",
};

/**
 * Authoritative active journey result model connecting planner inputs,
 * OSRM geometry, map polyline/waypoint layers, and route comparison cards.
 */
export interface ActiveJourneyResult {
  requestId: string;
  origin: {
    name: string;
    displayName: string;
    lat: number;
    lng: number;
  };
  destination: {
    name: string;
    displayName: string;
    lat: number;
    lng: number;
  };
  travelMode: TravelMode;
  routes: RouteOption[];
  activeRouteId: string;
  fastestRouteId: string;
  recommendedRouteId: string;
  tradeoffExplanation?: string;
  regionalAdvisories?: MatchedRouteIncident[];
  incidentServiceStatus?: "ok" | "empty" | "error";
  incidentServiceNotice?: string;
  calculatedAt: string;
}

export interface SafetyFactorWeight {
  id: string;
  label: string;
  percentage: number;
  value: number | null; // Evaluated factor score (0-100)
  contribution: number | null; // Weighted contribution towards total score
  availability: DataAvailability;
  color: string;
  explanation: string;
  sourceTimestamp: string | null;
}

export interface DataQualitySummary {
  availability: DataAvailability;
  missingSources: string[];
  limitations: string[];
  lastAssessedAt: string;
}

export interface SafetyMapMarker {
  id: string;
  type:
    | "incident"
    | "safe_zone"
    | "lighting"
    | "transport"
    | "police"
    | "hospital"
    | "emergency"
    | "community";
  title: string;
  description: string;
  lat: number;
  lng: number;
  severity: "LOW" | "MODERATE" | "HIGH" | "CRITICAL" | "SAFE";
  verified: boolean;
  timeAgo: string;
}

export interface AnalysisContext {
  coordinates: { lat: number; lng: number };
  displayName: string;
  administrativeJurisdiction: {
    locality?: string;
    subdivision?: string;
    district?: string;
    city?: string;
    state?: string;
  };
  radiusKm: number;
  timeWindow: TimeFilterOption;
  selectedRouteId?: string | null;
  selectedRouteLabel?: string | null;
  selectedRouteGeometry?: [number, number][] | null;
  requestVersion: number;
  assessedAt: string;
}

export interface SafetyIntelligencePayload {
  areaAssessment: AreaSafetyData;
  keyInsights: KeyInsightItem[];
  currentConditions: CurrentConditionData;
  nearbyInsights: NearbyInsight[];
  routes: RouteOption[];
  factorWeights: SafetyFactorWeight[];
  dataQuality: DataQualitySummary;
  analysisContext?: AnalysisContext;
  userLocation: {
    name: string;
    coordinates: { lat: number; lng: number };
  };
  mapFeatures: {
    markers: SafetyMapMarker[];
    heatPoints: Array<{ lat: number; lng: number; intensity: number }>;
    safeZonesCount: number;
    incidentCount: number;
    lightingIssueCount: number;
    transitStopCount: number;
  };
  sourceHealth?: {
    community: "available" | "unavailable" | "partial";
    news: "available" | "unavailable" | "partial";
    safeZones: "available" | "unavailable" | "partial";
    transit: "available" | "unavailable" | "partial";
    overpass?: "available" | "unavailable" | "partial";
  };
  searchRadiusKm?: number;
  mlPrediction?: {
    predicted_risk_level: "Low" | "Moderate" | "High" | "Critical";
    numerical_risk_score: number;
    safety_score: number;
    confidence: number;
    class_probabilities: Record<string, number>;
    contributing_factors: Array<{
      factor: string;
      importance: number;
      observed_value: number;
      impact: string;
    }>;
    explainable_summary: string;
    model_version: string;
    prediction_timestamp: string;
    is_genuine_ml: boolean;
  };
}

// ---------------------------------------------------------------------------
// 2. Zod Validation Schemas
// ---------------------------------------------------------------------------

export const safetyQueryInputSchema = z.object({
  areaName: z.string().trim().max(120).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  timeFilter: z
    .enum(["Current Location", "Day", "Night", "Week", "Custom"])
    .optional()
    .default("Current Location"),
  radiusKm: z.coerce.number().min(0.5).max(50).optional().default(1),
  district: z.string().trim().optional(),
  city: z.string().trim().optional(),
  state: z.string().trim().optional(),
  routeId: z.string().trim().max(120).optional(),
  routeLabel: z.string().trim().max(240).optional(),
  routeGeometry: z.array(z.tuple([z.number(), z.number()])).max(5000).optional(),
});

export type SafetyQueryInput = z.infer<typeof safetyQueryInputSchema>;

export const routeQueryInputSchema = z.object({
  from: z.string().trim().min(2, "Starting origin required").max(160),
  to: z.string().trim().min(2, "Destination required").max(160),
  travelMode: z.enum(["walking", "bike", "car", "transit"]),
  fromCoords: z.object({ lat: z.number(), lng: z.number() }).optional(),
  toCoords: z.object({ lat: z.number(), lng: z.number() }).optional(),
});

export type RouteQueryInput = z.infer<typeof routeQueryInputSchema>;

export interface JourneyPlanningResult {
  requestId?: string;
  success: boolean;
  transitUnavailable?: boolean;
  from: string;
  to: string;
  resolvedFrom: { displayName: string; lat: number; lng: number };
  resolvedTo: { displayName: string; lat: number; lng: number };
  travelMode: TravelMode;
  routes: RouteOption[];
  fastestRouteId: string;
  recommendedRouteId: string;
  tradeoffExplanation: string;
  regionalAdvisories: MatchedRouteIncident[];
  incidentFreshnessTimestamp: string;
  dataAvailability: DataAvailability;
  incidentServiceStatus: "ok" | "empty" | "error";
  incidentServiceNotice?: string;
  limitations: string[];
  rankingPolicy: {
    version: string;
    description: string;
  };
}
