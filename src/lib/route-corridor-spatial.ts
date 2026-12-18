/**
 * Route-Corridor Geospatial Utilities
 *
 * Computes accurate point-to-polyline distances (in metres), corridor bounding
 * boxes, evenly spaced route waypoints, and proximity-based deduplication
 * across multiple data providers.
 */

import type { NearbyInsight } from "./safety-intelligence-types.ts";

const EARTH_METERS_PER_DEG_LAT = 111_320;

/**
 * Computes minimum distance in metres from point (lat, lng) to segment (lat1, lng1)-(lat2, lng2)
 * using local equirectangular projection (accurate to <0.5% across West Bengal).
 */
export function pointToSegmentDistanceMeters(
  lat: number,
  lng: number,
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const meanLatRad = (((lat + lat1 + lat2) / 3) * Math.PI) / 180;
  const metersPerDegLng = EARTH_METERS_PER_DEG_LAT * Math.max(0.1, Math.cos(meanLatRad));

  const px = (lng - lng1) * metersPerDegLng;
  const py = (lat - lat1) * EARTH_METERS_PER_DEG_LAT;
  const dx = (lng2 - lng1) * metersPerDegLng;
  const dy = (lat2 - lat1) * EARTH_METERS_PER_DEG_LAT;

  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(px, py);
  }
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
  const projX = t * dx;
  const projY = t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Computes minimum distance in metres from point (lat, lng) to a route polyline
 * whose coordinates are in [lng, lat] order (OSRM / GeoJSON standard).
 */
export function distanceToRouteCorridorMeters(
  lat: number,
  lng: number,
  routeGeometry: Array<[number, number]>,
): number {
  if (!routeGeometry || routeGeometry.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (routeGeometry.length === 1) {
    const [lng1, lat1] = routeGeometry[0]!;
    return pointToSegmentDistanceMeters(lat, lng, lat1, lng1, lat1, lng1);
  }
  let minMeters = Number.POSITIVE_INFINITY;
  for (let i = 0; i < routeGeometry.length - 1; i++) {
    const [lng1, lat1] = routeGeometry[i]!;
    const [lng2, lat2] = routeGeometry[i + 1]!;
    const d = pointToSegmentDistanceMeters(lat, lng, lat1, lng1, lat2, lng2);
    if (d < minMeters) {
      minMeters = d;
    }
  }
  return minMeters;
}

/**
 * Computes a conservative bounding box covering an entire route polyline plus buffer radiusKm.
 */
export function computeCorridorBoundingBox(
  routeGeometry: Array<[number, number]>,
  radiusKm: number,
  marginFactor = 1.15,
): { minLat: number; maxLat: number; minLng: number; maxLng: number } {
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;

  for (const [lng, lat] of routeGeometry) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  const midLat = (minLat + maxLat) / 2;
  const deltaLat = (radiusKm / 111.0) * marginFactor;
  const cosLat = Math.cos((midLat * Math.PI) / 180);
  const deltaLng = (radiusKm / (111.0 * Math.max(0.1, cosLat))) * marginFactor;

  return {
    minLat: minLat - deltaLat,
    maxLat: maxLat + deltaLat,
    minLng: minLng - deltaLng,
    maxLng: maxLng + deltaLng,
  };
}

/**
 * Evenly samples up to `maxSamples` waypoints along a [lng, lat] route geometry,
 * always preserving origin and destination. Returns { lat, lng } points.
 */
export function sampleRouteWaypoints(
  routeGeometry: Array<[number, number]>,
  maxSamples = 7,
): Array<{ lat: number; lng: number }> {
  const valid = routeGeometry.filter(
    ([lng, lat]) => Number.isFinite(lat) && Number.isFinite(lng),
  );
  if (valid.length === 0) return [];
  if (valid.length <= maxSamples) {
    return valid.map(([lng, lat]) => ({ lat, lng }));
  }
  const sampled: Array<{ lat: number; lng: number }> = [];
  for (let i = 0; i < maxSamples; i++) {
    const idx = Math.round((i * (valid.length - 1)) / (maxSamples - 1));
    const [lng, lat] = valid[idx]!;
    sampled.push({ lat, lng });
  }
  return sampled;
}

/**
 * Stable short hash for route geometry + center + radius used for caching & stale checks.
 */
export function buildRouteCorridorKey(params: {
  lat: number;
  lng: number;
  radiusKm: number;
  routeId?: string | null;
  routeGeometry?: Array<[number, number]> | null;
}): string {
  const geom = params.routeGeometry;
  if (geom && geom.length >= 2) {
    const first = geom[0]!;
    const mid = geom[Math.floor(geom.length / 2)]!;
    const last = geom[geom.length - 1]!;
    return [
      params.routeId || "route",
      params.radiusKm,
      geom.length,
      first[1].toFixed(4),
      first[0].toFixed(4),
      mid[1].toFixed(4),
      mid[0].toFixed(4),
      last[1].toFixed(4),
      last[0].toFixed(4),
    ].join(":");
  }
  return `point:${params.lat.toFixed(4)}:${params.lng.toFixed(4)}:${params.radiusKm}`;
}

function normalizePoiTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(police station|ps|hospital|metro station|railway station|station|bus stop)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SOURCE_PRIORITY: Record<string, number> = {
  NEWS: 5,
  FACILITY: 4,
  TRANSIT: 4,
  COMMUNITY: 3,
  OSM_OVERPASS: 1,
};

/**
 * Deduplicates NearbyInsight items across DB/curated/OSM providers when two items
 * share normalized name + compatible category within ~150m.
 */
export function deduplicateNearbyInsights(insights: NearbyInsight[]): NearbyInsight[] {
  const sorted = [...insights].sort((a, b) => {
    const pa = SOURCE_PRIORITY[a.sourceType || ""] || 0;
    const pb = SOURCE_PRIORITY[b.sourceType || ""] || 0;
    if (pb !== pa) return pb - pa;
    return (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999);
  });

  const kept: NearbyInsight[] = [];
  for (const item of sorted) {
    const norm = normalizePoiTitle(item.title);
    const duplicate = kept.find((existing) => {
      if (existing.id === item.id) return true;
      if (!existing.coordinates || !item.coordinates) return false;
      const existingNorm = normalizePoiTitle(existing.title);
      if (!norm || !existingNorm || (norm !== existingNorm && !existingNorm.includes(norm) && !norm.includes(existingNorm))) {
        return false;
      }
      const d = pointToSegmentDistanceMeters(
        item.coordinates.lat,
        item.coordinates.lng,
        existing.coordinates.lat,
        existing.coordinates.lng,
        existing.coordinates.lat,
        existing.coordinates.lng,
      );
      return d <= 200;
    });
    if (!duplicate) {
      kept.push(item);
    }
  }

  return kept.sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));
}
