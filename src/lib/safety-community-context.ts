/**
 * Community Safety Context & Nearby Multi-Source Intelligence Service
 *
 * Gathers, calibrates, and filters real-time safety data within a specified radius:
 * 1. Community hazard & safe-haven reports (with verification & dispute scoring).
 * 2. Approved and geographically confirmed Safety News incidents.
 * 3. Verified Safe-Zone facilities (police stations, hospitals, shelters, 24/7 pharmacies).
 * 4. Operational transit hubs & metro stations.
 *
 * Implements accurate spatial filtering (metres), locality area-overlap detection,
 * source provenance attribution, and graceful degradation if individual feeds fail.
 */

import type { NearbyInsight, SafetyMapMarker } from "./safety-intelligence-types.ts";
import { getNearbyTransitHubs } from "./safety-transit.server.ts";
import { isKnownSyntheticOrTestUrl } from "./evidence-validator.server.ts";
import {
  computeCorridorBoundingBox,
  deduplicateNearbyInsights,
  distanceToRouteCorridorMeters,
} from "./route-corridor-spatial.ts";
import { fetchOverpassCorridorInsights } from "./overpass-corridor.server.ts";

export interface EvaluatedCommunityReport {
  id: string;
  title: string;
  category: string;
  status: "PENDING" | "UNDER_REVIEW" | "VERIFIED" | "RESOLVED" | "DISPUTED";
  severity: "LOW" | "MODERATE" | "HIGH" | "CRITICAL";
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  ageHours: number;
  timeDecayWeight: number;
  severityWeight: number;
  reliabilityWeight: number;
  compositeHazardScore: number;
  isSafeHaven: boolean;
  isResolved: boolean;
  isActiveHazard: boolean;
  verificationCount: number;
  disputeCount: number;
  createdAt: string;
}

export interface NearbySourceHealth {
  community: "available" | "unavailable" | "partial";
  news: "available" | "unavailable" | "partial";
  safeZones: "available" | "unavailable" | "partial";
  transit: "available" | "unavailable" | "partial";
  overpass?: "available" | "unavailable" | "partial";
}

export interface CommunityContextDiagnostics {
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  timeWindowHours: number;
  communityTotalInDb: number;
  communityExcludedTimeWindow: number;
  communityExcludedMissingCoords: number;
  communityExcludedOutsideRadius: number;
  communityEligibleCount: number;
  newsApprovedInDb: number;
  safetyIncidentsVerifiedInDb: number;
  safetyIncidentsEligibleCount: number;
}

export interface CommunitySafetyContextResult {
  availability: "available" | "partial" | "unavailable";
  totalReportsInArea: number;
  activeHazardsCount: number;
  verifiedHazardsCount: number;
  unverifiedHazardsCount: number;
  resolvedCount: number;
  safeHavensCount: number;
  lightingIssuesCount: number;
  transitIssuesCount: number;
  communitySafetyIndex: number; // 0-100 (higher = safer)
  evaluatedReports: EvaluatedCommunityReport[];
  nearbyInsights: NearbyInsight[];
  mapMarkers: SafetyMapMarker[];
  explanation: string;
  limitations: string[];
  sourceHealth?: NearbySourceHealth;
  searchRadiusMeters?: number;
  diagnostics?: CommunityContextDiagnostics;
}

/**
 * Calculates a conservative geographic bounding box around a center point for a given radius in kilometers.
 * Margin factor expands the box to ensure boundary candidates and edge overlaps are included.
 */
export function calculateBoundingBox(
  lat: number,
  lng: number,
  radiusKm: number,
  marginFactor = 1.15,
): { minLat: number; maxLat: number; minLng: number; maxLng: number } {
  const deltaLat = (radiusKm / 111.0) * marginFactor;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const deltaLng = (radiusKm / (111.0 * Math.max(0.1, cosLat))) * marginFactor;
  return {
    minLat: lat - deltaLat,
    maxLat: lat + deltaLat,
    minLng: lng - deltaLng,
    maxLng: lng + deltaLng,
  };
}

/**
 * Calculates Great-Circle Distance (Haversine formula) in meters between two lat/lng coordinates.
 */
export function calculateHaversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000; // Radius of Earth in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Formats time elapsed into human readable string.
 */
export function formatTimeAgo(createdAt: Date): string {
  const diffMs = Date.now() - createdAt.getTime();
  const diffMins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
  if (diffMins < 60) return `${diffMins} mins ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 30) return `${diffDays} days ago`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths} month${diffMonths > 1 ? "s" : ""} ago`;
}

/**
 * Formats distance in meters to a human readable label.
 */
export function formatDistance(meters: number | null): string {
  if (meters === null || isNaN(meters)) return "Within sector";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Formats facility category code to human readable label.
 */
function formatFacilityCategory(cat: string): string {
  switch (cat) {
    case "POLICE_STATION":
      return "Police Station";
    case "HOSPITAL":
      return "Emergency Hospital";
    case "WOMENS_SHELTER":
      return "Women's Shelter & Crisis Haven";
    case "PHARMACY":
      return "24/7 Pharmacy";
    case "SAFE_HAVEN":
      return "Safe Haven Outpost";
    default:
      return "Safe Facility";
  }
}

/**
 * Queries multi-source safety feeds and processes them into calibrated safety intelligence features.
 */
export async function getCommunitySafetyContext(params: {
  lat?: number;
  lng?: number;
  radiusKm?: number;
  timeWindowHours?: number;
  routeGeometry?: Array<[number, number]> | null;
  routeId?: string | null;
}): Promise<CommunitySafetyContextResult> {
  const { db } = await import("./db.ts");

  const centerLat = params.lat ?? 22.5735;
  const centerLng = params.lng ?? 88.4331;
  const radiusKm = params.radiusKm ?? 1;
  const radiusMeters = radiusKm * 1000;
  const routeGeometry =
    Array.isArray(params.routeGeometry) && params.routeGeometry.length >= 2
      ? params.routeGeometry
      : null;
  const hasRoute = Boolean(routeGeometry);
  const activeBbox = hasRoute
    ? computeCorridorBoundingBox(routeGeometry!, radiusKm, 1.15)
    : calculateBoundingBox(centerLat, centerLng, radiusKm, 1.15);
  const measureDistance = (lat: number, lng: number): number =>
    hasRoute
      ? distanceToRouteCorridorMeters(lat, lng, routeGeometry!)
      : calculateHaversineDistance(centerLat, centerLng, lat, lng);
  const timeWindowHours = params.timeWindowHours ?? 90 * 24; // 90 days default for real community records
  const cutoffTime = new Date(Date.now() - timeWindowHours * 60 * 60 * 1000);

  const diagnostics: CommunityContextDiagnostics = {
    centerLat,
    centerLng,
    radiusKm,
    timeWindowHours,
    communityTotalInDb: 0,
    communityExcludedTimeWindow: 0,
    communityExcludedMissingCoords: 0,
    communityExcludedOutsideRadius: 0,
    communityEligibleCount: 0,
    newsApprovedInDb: 0,
    safetyIncidentsVerifiedInDb: 0,
    safetyIncidentsEligibleCount: 0,
  };

  const sourceHealth: NearbySourceHealth = {
    community: "available",
    news: "available",
    safeZones: "available",
    transit: "available",
  };

  const allNearbyInsights: NearbyInsight[] = [];
  const allMapMarkers: SafetyMapMarker[] = [];

  // =========================================================================
  // 1. Community Hazard & Safety Reports
  // =========================================================================
  const evaluatedReports: EvaluatedCommunityReport[] = [];
  let totalHazardSum = 0;
  let totalResolvedBonus = 0;
  let activeHazardsCount = 0;
  let verifiedHazardsCount = 0;
  let unverifiedHazardsCount = 0;
  let communitySafeHavensCount = 0;
  let lightingIssuesCount = 0;
  let communityTransitIssuesCount = 0;
  let resolvedCount = 0;

  try {
    diagnostics.communityTotalInDb = await db.communityReport.count({
      where: { status: { not: "REJECTED" } },
    });
    const rawReports = await db.communityReport.findMany({
      where: {
        status: { not: "REJECTED" },
        created_at: { gte: cutoffTime },
        latitude: { not: null, gte: activeBbox.minLat, lte: activeBbox.maxLat },
        longitude: { not: null, gte: activeBbox.minLng, lte: activeBbox.maxLng },
      },
      select: {
        id: true,
        category: true,
        title: true,
        description: true,
        location_name: true,
        latitude: true,
        longitude: true,
        status: true,
        severity: true,
        verification_count: true,
        dispute_count: true,
        created_at: true,
        resolved_at: true,
      },
      orderBy: { created_at: "desc" },
    });

    for (const report of rawReports) {
      if (report.latitude === null || report.longitude === null) {
        diagnostics.communityExcludedMissingCoords++;
        continue;
      }

      const distanceMeters = measureDistance(report.latitude, report.longitude);

      if (distanceMeters > radiusMeters) {
        diagnostics.communityExcludedOutsideRadius++;
        continue;
      }
      diagnostics.communityEligibleCount++;

      const ageHours = (Date.now() - report.created_at.getTime()) / (1000 * 60 * 60);
      const timeDecayWeight = ageHours < 6 ? 1.0 : ageHours < 24 ? 0.85 : ageHours < 72 ? 0.6 : 0.3;
      const severityWeight =
        report.severity === "CRITICAL"
          ? 1.0
          : report.severity === "HIGH"
            ? 0.75
            : report.severity === "MODERATE"
              ? 0.5
              : 0.25;

      const disputePenalty =
        report.dispute_count > 0 ? Math.max(0.2, 1 - report.dispute_count * 0.25) : 1.0;
      const isVerified = report.status === "VERIFIED";
      const verificationBonus = isVerified ? 1.0 : 0.65;
      const reliabilityWeight = verificationBonus * disputePenalty;

      const isSafeHaven = report.category === "SAFE_HAVEN";
      const isResolved = report.status === "RESOLVED" || report.resolved_at !== null;
      const isActiveHazard = !isSafeHaven && !isResolved;

      if (report.category === "POOR_LIGHTING") lightingIssuesCount++;
      if (report.category === "TRANSPORT_ISSUE") communityTransitIssuesCount++;

      let compositeHazardScore = 0;

      if (isActiveHazard) {
        activeHazardsCount++;
        if (isVerified) verifiedHazardsCount++;
        else unverifiedHazardsCount++;
        compositeHazardScore = severityWeight * timeDecayWeight * reliabilityWeight * 15;
        totalHazardSum += compositeHazardScore;
      } else if (isSafeHaven) {
        communitySafeHavensCount++;
        totalResolvedBonus += 5 * reliabilityWeight;
      } else if (isResolved) {
        resolvedCount++;
        totalResolvedBonus += 3 * reliabilityWeight;
      }

      evaluatedReports.push({
        id: report.id,
        title: report.title,
        category: report.category,
        status: report.status as EvaluatedCommunityReport["status"],
        severity: report.severity as EvaluatedCommunityReport["severity"],
        locationName: report.location_name,
        latitude: report.latitude,
        longitude: report.longitude,
        distanceMeters,
        ageHours,
        timeDecayWeight,
        severityWeight,
        reliabilityWeight,
        compositeHazardScore,
        isSafeHaven,
        isResolved,
        isActiveHazard,
        verificationCount: report.verification_count,
        disputeCount: report.dispute_count,
        createdAt: report.created_at.toISOString(),
      });

      // Format into NearbyInsight
      let insightCategory: NearbyInsight["category"] = "incident";
      let badgeVariant: NearbyInsight["badgeVariant"] = "red";
      let severityLabel: NearbyInsight["severity"] = "High Risk";

      if (isSafeHaven) {
        insightCategory = "safe_zone";
        badgeVariant = "green";
        severityLabel = "Always Active";
      } else if (report.category === "POOR_LIGHTING") {
        insightCategory = "lighting";
        badgeVariant = "amber";
        severityLabel = "Moderate";
      } else if (report.category === "TRANSPORT_ISSUE") {
        insightCategory = "transport";
        badgeVariant = "purple";
        severityLabel = "Good Activity";
      } else if (report.severity === "MODERATE" || report.severity === "LOW") {
        badgeVariant = "amber";
        severityLabel = "Moderate";
      }

      allNearbyInsights.push({
        id: `comm-${report.id}`,
        title: report.title,
        location: report.location_name || "Community Corridor",
        distance: formatDistance(distanceMeters),
        distanceMeters: distanceMeters !== null ? Math.round(distanceMeters) : null,
        timeAgo: formatTimeAgo(new Date(report.created_at)),
        category: insightCategory,
        severity: severityLabel,
        badgeVariant,
        verificationStatus: report.status as NearbyInsight["verificationStatus"],
        verificationCount: report.verification_count,
        disputeCount: report.dispute_count,
        coordinates:
          report.latitude !== null && report.longitude !== null
            ? { lat: report.latitude, lng: report.longitude }
            : null,
        createdAt: report.created_at.toISOString(),
        isResolved,
        sourceType: "COMMUNITY",
        sourceName: "Verified Community Report",
        description: report.description || undefined,
        precision: "PRECISE",
        areaOverlap: false,
        canRoute: isSafeHaven,
      });

      if (report.latitude !== null && report.longitude !== null) {
        allMapMarkers.push({
          id: `comm-marker-${report.id}`,
          type: insightCategory,
          title: report.title,
          description: `${report.location_name || "Local Area"} • ${report.verification_count} verifications`,
          lat: report.latitude,
          lng: report.longitude,
          severity: isSafeHaven ? "SAFE" : (report.severity as SafetyMapMarker["severity"]),
          verified: report.status === "VERIFIED" || report.status === "RESOLVED",
          timeAgo: formatTimeAgo(new Date(report.created_at)),
        });
      }
    }
  } catch (commErr) {
    console.warn("Notice: Community report query fallback:", commErr);
    sourceHealth.community = "unavailable";
  }

  // =========================================================================
  // 2. Approved & Geographically Confirmed Safety News Incidents
  // =========================================================================
  try {
    const newsBbox = calculateBoundingBox(centerLat, centerLng, radiusKm + 5.5, 1.15);
    const rawNews = await db.newsIncident.findMany({
      where: {
        review_status: "APPROVED",
        geocoding_status: "CONFIRMED",
        latitude: { not: null, gte: newsBbox.minLat, lte: newsBbox.maxLat },
        longitude: { not: null, gte: newsBbox.minLng, lte: newsBbox.maxLng },
      },
      orderBy: { article_published_at: "desc" },
      select: {
        id: true,
        category: true,
        summary: true,
        locality: true,
        city: true,
        district: true,
        state: true,
        location_wording: true,
        location_precision: true,
        latitude: true,
        longitude: true,
        geocoding_bbox: true,
        incident_date_start: true,
        incident_date_end: true,
        incident_date_inferred: true,
        article_published_at: true,
        primary_source_name: true,
        primary_source_url: true,
        geocoding_label: true,
      },
    });

    for (const inc of rawNews) {
      if (inc.latitude === null || inc.longitude === null) continue;

      // Exclude synthetic or test URLs from community context
      if (isKnownSyntheticOrTestUrl(inc.primary_source_url)) continue;

      // Exclude broad regional records (CITY, DISTRICT, STATE, UNKNOWN) from localized nearby count and pinpoint pins
      if (inc.location_precision !== "LOCALITY") continue;

      const d = measureDistance(inc.latitude, inc.longitude);

      let isInside = false;
      let isAreaOverlap = false;
      let areaOverlapLabel: string | null = null;
      let formattedDist = formatDistance(d);

      if (inc.location_precision === "LOCALITY" || inc.location_precision === "UNKNOWN") {
        // Locality-level records: check bounding box or estimated radius overlap
        if (
          Array.isArray(inc.geocoding_bbox) &&
          inc.geocoding_bbox.length === 4 &&
          inc.geocoding_bbox.every((v) => typeof v === "number" && !isNaN(v))
        ) {
          const [minLat, minLng, maxLat, maxLng] = inc.geocoding_bbox;
          const closestLat = Math.max(minLat, Math.min(centerLat, maxLat));
          const closestLng = Math.max(minLng, Math.min(centerLng, maxLng));
          const distToBox = calculateHaversineDistance(
            centerLat,
            centerLng,
            closestLat,
            closestLng,
          );
          isInside = distToBox <= radiusMeters;
        } else {
          // Estimated locality radius (1200 m)
          isInside = d <= radiusMeters + 1200;
        }

        if (isInside) {
          isAreaOverlap = true;
          areaOverlapLabel = "Reported area overlaps your search area";
          formattedDist = `Locality (~${formatDistance(d)})`;
        }
      } else {
        // Precise address / transit station / intersection
        isInside = d <= radiusMeters;
      }

      if (!isInside) continue;

      const isCriticalCat =
        inc.category === "SEXUAL_ASSAULT" || inc.category === "HOMICIDE_VIOLENCE";
      const catSeverity: NearbyInsight["severity"] = isCriticalCat ? "High Risk" : "Moderate";
      const locationLabel =
        [inc.locality, inc.city].filter(Boolean).join(", ") ||
        inc.location_wording ||
        "Verified Sector";

      activeHazardsCount++;

      allNearbyInsights.push({
        id: `news-${inc.id}`,
        title: inc.summary,
        location: locationLabel,
        distance: formattedDist,
        distanceMeters: Math.round(d),
        timeAgo: formatTimeAgo(
          new Date(inc.incident_date_start || inc.article_published_at || Date.now()),
        ),
        category: "incident",
        severity: catSeverity,
        badgeVariant: isCriticalCat ? "red" : "amber",
        verificationStatus: "VERIFIED",
        verificationCount: 1,
        disputeCount: 0,
        coordinates: { lat: inc.latitude, lng: inc.longitude },
        createdAt:
          inc.article_published_at?.toISOString() ||
          inc.incident_date_start?.toISOString() ||
          new Date().toISOString(),
        isResolved: false,
        sourceType: "NEWS",
        sourceName: inc.primary_source_name,
        sourceUrl: inc.primary_source_url,
        incidentDate: inc.incident_date_start ? inc.incident_date_start.toISOString() : null,
        publishedDate: inc.article_published_at ? inc.article_published_at.toISOString() : null,
        description: `${inc.summary} (Source: ${inc.primary_source_name})`,
        precision: inc.location_precision === "LOCALITY" ? "LOCALITY" : "PRECISE",
        areaOverlap: isAreaOverlap,
        areaOverlapLabel,
        canRoute: false,
        bbox:
          Array.isArray(inc.geocoding_bbox) && inc.geocoding_bbox.length === 4
            ? (inc.geocoding_bbox as [number, number, number, number])
            : null,
      });

      allMapMarkers.push({
        id: `news-marker-${inc.id}`,
        type: "incident",
        title: inc.summary,
        description: `Verified News • ${inc.primary_source_name}`,
        lat: inc.latitude,
        lng: inc.longitude,
        severity: isCriticalCat ? "CRITICAL" : "HIGH",
        verified: true,
        timeAgo: formatTimeAgo(
          new Date(inc.incident_date_start || inc.article_published_at || Date.now()),
        ),
      });
    }
  } catch (newsErr) {
    console.warn("Notice: News incidents query fallback:", newsErr);
    sourceHealth.news = "unavailable";
  }

  // =========================================================================
  // 3. Verified Safe-Zone Facilities (Police, Hospitals, Shelters, Pharmacies)
  // =========================================================================
  let totalFacilitiesCount = 0;
  try {
    let facilities: any[] = [];
    try {
      facilities = await db.safetyFacility.findMany({
        where: {
          latitude: { gte: activeBbox.minLat, lte: activeBbox.maxLat },
          longitude: { gte: activeBbox.minLng, lte: activeBbox.maxLng },
        },
      });
    } catch {
      // DB offline fallback
    }

    if (!facilities || facilities.length === 0) {
      const { DEFAULT_FACILITIES } = await import("./safe-zones.server.ts");
      facilities = DEFAULT_FACILITIES.map((f, i) => ({
        id: `facility-${i + 1}`,
        name: f.name,
        category: f.category,
        address: f.address,
        contact_phone: f.contact_phone,
        operating_hours: f.operating_hours,
        latitude: f.latitude,
        longitude: f.longitude,
        verification_status: "VERIFIED",
        notes: f.notes,
      }));
    }

    for (const fac of facilities) {
      const d = measureDistance(fac.latitude, fac.longitude);
      if (d <= radiusMeters) {
        totalFacilitiesCount++;
        const categoryLabel = formatFacilityCategory(fac.category);

        allNearbyInsights.push({
          id: `facility-${fac.id}`,
          title: fac.name,
          location: fac.address,
          distance: formatDistance(d),
          distanceMeters: Math.round(d),
          timeAgo: fac.operating_hours || "24/7",
          category: "safe_zone",
          severity: "Always Active",
          badgeVariant: "green",
          verificationStatus: "VERIFIED",
          verificationCount: 1,
          disputeCount: 0,
          coordinates: { lat: fac.latitude, lng: fac.longitude },
          createdAt: new Date().toISOString(),
          isResolved: true,
          sourceType: "FACILITY",
          sourceName: "Verified Public Facility",
          facilityType: categoryLabel,
          operatingHours: fac.operating_hours || "24/7",
          contactPhone: fac.contact_phone || null,
          description: fac.notes || fac.address,
          precision: "PRECISE",
          areaOverlap: false,
          canRoute: true,
        });

        allMapMarkers.push({
          id: `safe-marker-${fac.id}`,
          type: "safe_zone",
          title: fac.name,
          description: `${categoryLabel} • ${fac.operating_hours || "24/7"}`,
          lat: fac.latitude,
          lng: fac.longitude,
          severity: "SAFE",
          verified: true,
          timeAgo: fac.operating_hours || "24/7",
        });
      }
    }
  } catch (facErr) {
    console.warn("Notice: Safe zones facility query fallback:", facErr);
    sourceHealth.safeZones = "unavailable";
  }

  // =========================================================================
  // 4. Verified Transit Nodes & Metro Interchanges
  // =========================================================================
  let totalTransitNodesCount = 0;
  try {
    const transitData = getNearbyTransitHubs(centerLat, centerLng, radiusMeters, routeGeometry);
    totalTransitNodesCount = transitData.insights.length;
    allNearbyInsights.push(...transitData.insights);
    allMapMarkers.push(...transitData.markers);
  } catch (transitErr) {
    console.warn("Notice: Transit hubs query fallback:", transitErr);
    sourceHealth.transit = "unavailable";
  }

  // =========================================================================
  // 4b. Verified Geolocated SafetyIncident Records (Excluding District/State Aggregates)
  // =========================================================================
  try {
    diagnostics.safetyIncidentsVerifiedInDb = await db.safetyIncident.count({
      where: {
        verification_status: "VERIFIED",
        latitude: { not: null },
        longitude: { not: null },
      },
    });
    const verifiedSafetyIncidents = await db.safetyIncident.findMany({
      where: {
        verification_status: "VERIFIED",
        location_precision: { in: ["LOCALITY", "CITY", "PRECISE"] },
        latitude: { not: null, gte: activeBbox.minLat, lte: activeBbox.maxLat },
        longitude: { not: null, gte: activeBbox.minLng, lte: activeBbox.maxLng },
      },
      orderBy: { incident_date: "desc" },
      take: 100,
    });

    for (const si of verifiedSafetyIncidents) {
      if (si.latitude === null || si.longitude === null) continue;
      const distM = measureDistance(si.latitude, si.longitude);
      if (distM > radiusMeters) continue;

      diagnostics.safetyIncidentsEligibleCount++;
      activeHazardsCount++;
      verifiedHazardsCount++;

      const sev =
        si.severity === "CRITICAL" || si.severity === "HIGH"
          ? ("High Risk" as const)
          : ("Moderate" as const);
      const badge = sev === "High Risk" ? ("red" as const) : ("amber" as const);

      allNearbyInsights.push({
        id: `si-${si.id}`,
        title: `${si.crime_category.replace(/_/g, " ")}`,
        location: si.locality || si.city || si.district || "Verified Area",
        distance: formatDistance(distM),
        distanceMeters: Math.round(distM),
        timeAgo: formatTimeAgo(new Date(si.incident_date)),
        category: "incident",
        severity: sev,
        badgeVariant: badge,
        verificationStatus: "VERIFIED",
        verificationCount: 1,
        disputeCount: 0,
        coordinates: { lat: si.latitude, lng: si.longitude },
        createdAt: si.incident_date.toISOString(),
        isResolved: false,
        sourceType: "NEWS",
        sourceName: si.source_name,
        description: `${si.crime_subcategory || si.crime_category} • ${si.location_precision}`,
        precision: si.location_precision === "PRECISE" ? "PRECISE" : "LOCALITY",
        areaOverlap: false,
        canRoute: false,
      });

      allMapMarkers.push({
        id: `si-marker-${si.id}`,
        type: "incident",
        title: si.crime_category.replace(/_/g, " "),
        description: `${si.locality || si.city || "Verified Area"} • ${si.source_name}`,
        lat: si.latitude,
        lng: si.longitude,
        severity: si.severity === "CRITICAL" ? "CRITICAL" : si.severity === "HIGH" ? "HIGH" : "MODERATE",
        verified: true,
        timeAgo: formatTimeAgo(new Date(si.incident_date)),
      });
    }
  } catch (siErr) {
    console.warn("Notice: SafetyIncident query fallback:", siErr);
  }

  // =========================================================================
  // 4c. Live OpenStreetMap Overpass Corridor POIs (Police, Hospitals, Emergency, Transit)
  // =========================================================================
  try {
    const overpassData = await fetchOverpassCorridorInsights({
      centerLat,
      centerLng,
      radiusKm,
      routeGeometry,
      routeId: params.routeId,
    });
    sourceHealth.overpass = overpassData.status;
    if (overpassData.status === "available") {
      allNearbyInsights.push(...overpassData.insights);
      allMapMarkers.push(...overpassData.markers);
    }
  } catch (overpassErr) {
    console.warn("Notice: Overpass corridor query fallback:", overpassErr);
    sourceHealth.overpass = "unavailable";
  }

  // Deduplicate across DB, curated, and Overpass providers and sort by distance ascending
  const dedupedInsights = deduplicateNearbyInsights(allNearbyInsights);
  const keptIds = new Set(dedupedInsights.map((i) => i.id));
  const removedIds = new Set(
    allNearbyInsights.filter((i) => !keptIds.has(i.id)).map((i) => i.id),
  );
  if (removedIds.size > 0) {
    const keptMarkers = allMapMarkers.filter((m) => {
      if (removedIds.has(m.id)) return false;
      if (removedIds.has(m.id.replace(/^marker-/, ""))) return false;
      if (removedIds.has(m.id.replace(/^safe-marker-/, "facility-"))) return false;
      return true;
    });
    allMapMarkers.length = 0;
    allMapMarkers.push(...keptMarkers);
  }
  allNearbyInsights.length = 0;
  allNearbyInsights.push(...dedupedInsights);

  // Calculate Community Safety Index (0-100)
  let calculatedIndex = 88 - totalHazardSum + totalResolvedBonus;
  calculatedIndex = Math.max(35, Math.min(96, Math.round(calculatedIndex)));

  const overallAvailability =
    sourceHealth.community === "unavailable" &&
    sourceHealth.news === "unavailable" &&
    sourceHealth.safeZones === "unavailable"
      ? "unavailable"
      : sourceHealth.community === "unavailable" || sourceHealth.news === "unavailable"
        ? "partial"
        : "available";

  const totalSafeHavens = communitySafeHavensCount + totalFacilitiesCount;
  const totalTransit = communityTransitIssuesCount + totalTransitNodesCount;

  console.info(
    `[SafetyContext] center=(${centerLat.toFixed(4)},${centerLng.toFixed(4)}) radius=${radiusKm}km window=${timeWindowHours}h | commDB=${diagnostics.communityTotalInDb} commEligible=${diagnostics.communityEligibleCount} excludedRadius=${diagnostics.communityExcludedOutsideRadius} safetyIncEligible=${diagnostics.safetyIncidentsEligibleCount}`,
  );

  return {
    availability: overallAvailability,
    totalReportsInArea: allNearbyInsights.length,
    activeHazardsCount,
    verifiedHazardsCount,
    unverifiedHazardsCount,
    resolvedCount,
    safeHavensCount: totalSafeHavens,
    lightingIssuesCount,
    transitIssuesCount: totalTransit,
    communitySafetyIndex: calculatedIndex,
    evaluatedReports,
    nearbyInsights: allNearbyInsights,
    mapMarkers: allMapMarkers,
    sourceHealth,
    searchRadiusMeters: radiusMeters,
    diagnostics,
    explanation:
      allNearbyInsights.length === 0
        ? `No eligible reports, safe zones, or transit points recorded within ${radiusKm} km of this location.`
        : `${allNearbyInsights.length} nearby safety points evaluated within ${radiusKm} km (${activeHazardsCount} incidents/hazards, ${totalSafeHavens} safe havens, ${totalTransit} transit nodes).`,
    limitations: [
      "Distances reflect direct straight-line estimates; walking distance depends on street routing.",
      "Locality-level incidents indicate area overlap and do not pinpoint specific residential streets.",
      "Transit schedules reflect verified station presence; live train/bus arrivals are not tracked.",
    ],
  };
}
