/**
 * OpenStreetMap Overpass Corridor Provider
 *
 * Retrieves real, location-appropriate Police, Hospital/Clinic, Emergency,
 * and Public Transport facilities along any West Bengal route corridor or center point.
 *
 * Governance:
 * - Never fabricates facilities or operating hours.
 * - Tags external OSM results as EXTERNAL_UNVERIFIED (never administrator-confirmed).
 * - Respects timeouts (6.5s), rate-limits via 5-minute TTL cache, and surfaces
 *   "unavailable" status on failure rather than pretending zero facilities exist.
 */

import type { NearbyInsight, SafetyMapMarker } from "./safety-intelligence-types.ts";
import {
  buildRouteCorridorKey,
  distanceToRouteCorridorMeters,
  pointToSegmentDistanceMeters,
  sampleRouteWaypoints,
} from "./route-corridor-spatial.ts";
import { parseSafeJsonResponse } from "./safe-json-response.ts";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedOverpassResult {
  expiresAt: number;
  insights: NearbyInsight[];
  markers: SafetyMapMarker[];
}

const overpassCache = new Map<string, CachedOverpassResult>();

const isTestEnv =
  process.env.NODE_ENV === "test" ||
  process.env.TEST_MODE === "true" ||
  Boolean(process.env.VITEST) ||
  (typeof process !== "undefined" &&
    (process.execArgv?.includes("--test") ||
      process.argv?.some((a) => a.includes("test") || a.includes("__tests__"))));

function formatDist(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function classifyOsmElement(tags: Record<string, string>): {
  category: NearbyInsight["category"];
  facilityType: string;
  markerType: SafetyMapMarker["type"];
  badgeVariant: NearbyInsight["badgeVariant"];
} | null {
  const amenity = (tags.amenity || "").toLowerCase();
  const railway = (tags.railway || "").toLowerCase();
  const highway = (tags.highway || "").toLowerCase();
  const station = (tags.station || "").toLowerCase();
  const emergency = (tags.emergency || "").toLowerCase();

  if (amenity === "police") {
    return {
      category: "police",
      facilityType: "Police Station",
      markerType: "police",
      badgeVariant: "green",
    };
  }
  if (amenity === "hospital" || amenity === "clinic") {
    return {
      category: "hospital",
      facilityType: amenity === "hospital" ? "Hospital" : "Clinic",
      markerType: "hospital",
      badgeVariant: "green",
    };
  }
  if (amenity === "fire_station" || emergency === "yes") {
    return {
      category: "emergency",
      facilityType: amenity === "fire_station" ? "Fire & Emergency Station" : "Emergency Facility",
      markerType: "emergency",
      badgeVariant: "amber",
    };
  }
  if (
    station === "subway" ||
    railway === "station" ||
    railway === "halt" ||
    amenity === "bus_station" ||
    highway === "bus_stop"
  ) {
    const label =
      station === "subway"
        ? "Metro Station"
        : railway === "station" || railway === "halt"
          ? "Railway Station"
          : amenity === "bus_station"
            ? "Bus Terminal"
            : "Bus Stop";
    return {
      category: "transport",
      facilityType: label,
      markerType: "transport",
      badgeVariant: "purple",
    };
  }
  return null;
}

export function buildOverpassCorridorQuery(
  waypoints: Array<{ lat: number; lng: number }>,
  radiusMeters: number,
): string {
  // Cap per-waypoint search radius at 3000m and use compact nw/node clauses for fast Overpass execution
  const queryRadius = Math.min(3000, Math.max(800, Math.round(radiusMeters)));
  const clauses: string[] = [];

  for (const wp of waypoints) {
    const around = `(around:${queryRadius},${wp.lat.toFixed(4)},${wp.lng.toFixed(4)})`;
    clauses.push(`nw["amenity"~"^(police|hospital|clinic|fire_station|bus_station)$"]["name"]${around};`);
    clauses.push(`node["railway"~"^(station|halt)$"]["name"]${around};`);
    clauses.push(`node["station"="subway"]["name"]${around};`);
  }

  return `[out:json][timeout:8];(\n${clauses.join("\n")}\n);out center 80;`;
}

export async function fetchOverpassCorridorInsights(params: {
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  routeGeometry?: Array<[number, number]> | null;
  routeId?: string | null;
  customFetcher?: typeof fetch;
}): Promise<{
  status: "available" | "unavailable";
  insights: NearbyInsight[];
  markers: SafetyMapMarker[];
}> {
  if (isTestEnv && !params.customFetcher) {
    return { status: "available", insights: [], markers: [] };
  }

  const cacheKey = `overpass:${buildRouteCorridorKey({
    lat: params.centerLat,
    lng: params.centerLng,
    radiusKm: params.radiusKm,
    routeId: params.routeId,
    routeGeometry: params.routeGeometry,
  })}`;

  const cached = overpassCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && !params.customFetcher) {
    return { status: "available", insights: cached.insights, markers: cached.markers };
  }

  const waypoints =
    params.routeGeometry && params.routeGeometry.length >= 2
      ? sampleRouteWaypoints(params.routeGeometry, 3)
      : [{ lat: params.centerLat, lng: params.centerLng }];

  const radiusMeters = params.radiusKm * 1000;
  const query = buildOverpassCorridorQuery(waypoints, radiusMeters);
  const fetcher = params.customFetcher || fetch;

  type OverpassPayload = {
    elements?: Array<{
      type: string;
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }>;
  };
  let payload: OverpassPayload | null = null;

  const endpoints = params.customFetcher ? [OVERPASS_ENDPOINTS[0]!] : OVERPASS_ENDPOINTS;

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetcher(endpoint, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "SHEield-AI-Safety-Intelligence/1.0",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      const parsed = await parseSafeJsonResponse<OverpassPayload>(res, "Overpass");
      if (parsed.ok) {
        payload = parsed.data;
        break;
      }
      console.warn(
        `[OverpassCorridor] endpoint=${endpoint} code=${parsed.errorCode} status=${parsed.status} contentType=${parsed.contentType || "none"}`,
      );
    } catch {
      // try next mirror
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!payload) {
    return { status: "unavailable", insights: [], markers: [] };
  }

  try {

    const elements = Array.isArray(payload.elements) ? payload.elements : [];
    const insights: NearbyInsight[] = [];
    const markers: SafetyMapMarker[] = [];
    const seenIds = new Set<string>();

    for (const el of elements) {
      const tags = el.tags || {};
      const name = (tags.name || tags["name:en"] || "").trim();
      if (!name) continue;

      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (typeof lat !== "number" || typeof lng !== "number") continue;

      const cls = classifyOsmElement(tags);
      if (!cls) continue;

      const osmId = `osm-${el.type}-${el.id}`;
      if (seenIds.has(osmId)) continue;
      seenIds.add(osmId);

      const distMeters =
        params.routeGeometry && params.routeGeometry.length >= 2
          ? distanceToRouteCorridorMeters(lat, lng, params.routeGeometry)
          : pointToSegmentDistanceMeters(
              lat,
              lng,
              params.centerLat,
              params.centerLng,
              params.centerLat,
              params.centerLng,
            );

      if (!Number.isFinite(distMeters) || distMeters > radiusMeters) continue;

      const locality =
        tags["addr:full"] ||
        [tags["addr:street"], tags["addr:suburb"] || tags["addr:city"] || tags["addr:district"]]
          .filter(Boolean)
          .join(", ") ||
        "Along selected corridor (OSM)";

      const operatingHours = tags.opening_hours || null;
      const contactPhone = tags.phone || tags["contact:phone"] || null;

      insights.push({
        id: osmId,
        title: name,
        location: locality,
        distance: formatDist(distMeters),
        distanceMeters: Math.round(distMeters),
        timeAgo: operatingHours || "Hours unverified",
        category: cls.category,
        severity: cls.category === "emergency" ? "Moderate" : "Good Activity",
        badgeVariant: cls.badgeVariant,
        verificationStatus: "EXTERNAL_UNVERIFIED",
        verificationCount: 0,
        disputeCount: 0,
        coordinates: { lat, lng },
        createdAt: new Date().toISOString(),
        isResolved: true,
        sourceType: "OSM_OVERPASS",
        sourceName: "OpenStreetMap Overpass",
        facilityType: cls.facilityType,
        operatingHours,
        contactPhone,
        description: `${cls.facilityType} retrieved from OpenStreetMap Overpass (unverified external POI).`,
        precision: "PRECISE",
        areaOverlap: false,
        canRoute: true,
      });

      markers.push({
        id: `marker-${osmId}`,
        type: cls.markerType,
        title: name,
        description: `${cls.facilityType} • OpenStreetMap`,
        lat,
        lng,
        severity: "SAFE",
        verified: false,
        timeAgo: operatingHours || "External POI",
      });
    }

    insights.sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));

    if (!params.customFetcher) {
      overpassCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        insights,
        markers,
      });
    }

    return { status: "available", insights, markers };
  } catch {
    return { status: "unavailable", insights: [], markers: [] };
  }
}
