import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRouteCorridorKey,
  computeCorridorBoundingBox,
  deduplicateNearbyInsights,
  distanceToRouteCorridorMeters,
  sampleRouteWaypoints,
} from "../route-corridor-spatial.ts";
import { fetchOverpassCorridorInsights } from "../overpass-corridor.server.ts";
import { getCommunitySafetyContext } from "../safety-community-context.ts";
import type { NearbyInsight } from "../safety-intelligence-types.ts";

const WB_CORRIDORS: Array<{
  name: string;
  geometry: Array<[number, number]>; // [lng, lat]
}> = [
  { name: "Salt Lake -> Park Street", geometry: [[88.4331, 22.5735], [88.395, 22.565], [88.3539, 22.5535]] },
  { name: "Belgharia -> Barasat", geometry: [[88.3845, 22.6584], [88.431, 22.692], [88.481, 22.722]] },
  { name: "Howrah -> Serampore", geometry: [[88.3426, 22.5839], [88.349, 22.665], [88.341, 22.752]] },
  { name: "Krishnanagar -> Nabadwip", geometry: [[88.4966, 23.4013], [88.435, 23.404], [88.3665, 23.407]] },
  { name: "Bolpur -> Ilambazar", geometry: [[87.7005, 23.6687], [87.615, 23.645], [87.535, 23.627]] },
  { name: "Bankura -> Bishnupur", geometry: [[87.0715, 23.2324], [87.202, 23.145], [87.326, 23.068]] },
  { name: "Siliguri -> Jalpaiguri", geometry: [[88.4273, 26.7271], [88.575, 26.62], [88.719, 26.543]] },
  { name: "Kolkata -> Durgapur", geometry: [[88.3639, 22.5726], [87.8615, 23.2324], [87.3119, 23.5204]] },
];

test("Route-corridor spatial search covers intermediate waypoints and excludes out-of-region Kolkata POIs", async () => {
  for (const corridor of WB_CORRIDORS) {
    const bbox = computeCorridorBoundingBox(corridor.geometry, 3);
    assert.ok(bbox.minLat < bbox.maxLat && bbox.minLng < bbox.maxLng, `${corridor.name} bbox valid`);

    const waypoints = sampleRouteWaypoints(corridor.geometry, 6);
    assert.ok(waypoints.length >= 2);

    // Midpoint on route must have ~0m distance to route corridor
    const mid = corridor.geometry[1]!;
    const distMid = distanceToRouteCorridorMeters(mid[1], mid[0], corridor.geometry);
    assert.ok(distMid < 5, `${corridor.name} midpoint distance expected ~0m, got ${distMid}`);

    // Non-Kolkata-metro corridors must not include Kolkata-only facilities
    if (
      !corridor.name.includes("Salt Lake") &&
      !corridor.name.includes("Kolkata") &&
      !corridor.name.includes("Howrah")
    ) {
      const origin = corridor.geometry[0]!;
      const ctx = await getCommunitySafetyContext({
        lat: origin[1],
        lng: origin[0],
        radiusKm: 3,
        routeGeometry: corridor.geometry,
        routeId: corridor.name,
      });
      const kolkataLeak = ctx.nearbyInsights.find((i) =>
        i.location.toLowerCase().includes("park street") || i.title.toLowerCase().includes("lalbazar"),
      );
      assert.equal(kolkataLeak, undefined, `${corridor.name} must not leak Kolkata-only POIs`);
    }
  }
});

test("buildRouteCorridorKey differentiates alternative routes, swapped endpoints, and radius changes", () => {
  const geomA: Array<[number, number]> = [[88.3845, 22.6584], [88.481, 22.722]];
  const geomASwapped: Array<[number, number]> = [[88.481, 22.722], [88.3845, 22.6584]];
  const geomB: Array<[number, number]> = [[88.3845, 22.6584], [88.44, 22.7], [88.481, 22.722]];

  const key1 = buildRouteCorridorKey({ lat: 22.6584, lng: 88.3845, radiusKm: 1, routeId: "r1", routeGeometry: geomA });
  const key2 = buildRouteCorridorKey({ lat: 22.6584, lng: 88.3845, radiusKm: 3, routeId: "r1", routeGeometry: geomA });
  const keySwapped = buildRouteCorridorKey({ lat: 22.722, lng: 88.481, radiusKm: 1, routeId: "r1", routeGeometry: geomASwapped });
  const keyAlt = buildRouteCorridorKey({ lat: 22.6584, lng: 88.3845, radiusKm: 1, routeId: "r2", routeGeometry: geomB });

  assert.notEqual(key1, key2);
  assert.notEqual(key1, keySwapped);
  assert.notEqual(key1, keyAlt);
});

test("deduplicateNearbyInsights merges duplicate DB and Overpass POIs within 200m preferring verified DB", () => {
  const dbPolice: NearbyInsight = {
    id: "facility-1",
    title: "Park Street Police Station",
    location: "89 Park St, Kolkata",
    distance: "200 m",
    distanceMeters: 200,
    timeAgo: "24/7",
    category: "safe_zone",
    severity: "Always Active",
    badgeVariant: "green",
    verificationStatus: "VERIFIED",
    verificationCount: 1,
    disputeCount: 0,
    coordinates: { lat: 22.5492, lng: 88.3582 },
    createdAt: new Date().toISOString(),
    isResolved: true,
    sourceType: "FACILITY",
  };
  const osmPolice: NearbyInsight = {
    ...dbPolice,
    id: "osm-node-999",
    title: "Park Street PS",
    distance: "210 m",
    distanceMeters: 210,
    verificationStatus: "EXTERNAL_UNVERIFIED",
    sourceType: "OSM_OVERPASS",
    category: "police",
  };
  const deduped = deduplicateNearbyInsights([osmPolice, dbPolice]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]!.id, "facility-1");
});

test("fetchOverpassCorridorInsights classifies Police/Hospital/Emergency/Transit honestly and handles provider failure", async () => {
  const mockOkFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        elements: [
          { type: "node", id: 1, lat: 22.721, lon: 88.48, tags: { amenity: "police", name: "Barasat Police Station" } },
          { type: "node", id: 2, lat: 22.72, lon: 88.479, tags: { amenity: "hospital", name: "Barasat District Hospital", opening_hours: "24/7" } },
          { type: "node", id: 3, lat: 22.659, lon: 88.385, tags: { railway: "station", name: "Belgharia Railway Station" } },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  const okRes = await fetchOverpassCorridorInsights({
    centerLat: 22.6584,
    centerLng: 88.3845,
    radiusKm: 3,
    routeGeometry: [[88.3845, 22.6584], [88.481, 22.722]],
    routeId: "belgharia-barasat",
    customFetcher: mockOkFetch,
  });

  assert.equal(okRes.status, "available");
  assert.equal(okRes.insights.length, 3);
  const police = okRes.insights.find((i) => i.category === "police")!;
  assert.equal(police.verificationStatus, "EXTERNAL_UNVERIFIED");
  assert.equal(police.operatingHours, null); // Not fabricated!
  const hosp = okRes.insights.find((i) => i.category === "hospital")!;
  assert.equal(hosp.operatingHours, "24/7");
  assert.ok(okRes.insights.some((i) => i.category === "transport"));

  const mockFailFetch: typeof fetch = async () => new Response("Gateway Timeout", { status: 504 });
  const failRes = await fetchOverpassCorridorInsights({
    centerLat: 22.6584,
    centerLng: 88.3845,
    radiusKm: 3,
    routeGeometry: [[88.3845, 22.6584], [88.481, 22.722]],
    routeId: "belgharia-barasat-fail",
    customFetcher: mockFailFetch,
  });
  assert.equal(failRes.status, "unavailable");
  assert.deepEqual(failRes.insights, []);
});
