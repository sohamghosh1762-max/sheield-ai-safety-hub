import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateBoundingBox,
  calculateHaversineDistance,
  getCommunitySafetyContext,
} from "../safety-community-context.ts";
import {
  executeGetNcrbHistoricalIntelligence,
  resolveNcrbUnitForLocation,
} from "../ncrb-intelligence.server.ts";

test("calculateBoundingBox and calculateHaversineDistance accurately model 1km, 3km, and 5km radii", () => {
  const centerLat = 22.5735;
  const centerLng = 88.4331;

  for (const radiusKm of [1, 3, 5]) {
    const box = calculateBoundingBox(centerLat, centerLng, radiusKm);
    assert.ok(box.minLat < centerLat && box.maxLat > centerLat);
    assert.ok(box.minLng < centerLng && box.maxLng > centerLng);

    // Distance from center to box edge should exceed radiusKm * 1000 due to marginFactor
    const edgeDistMeters = calculateHaversineDistance(centerLat, centerLng, box.maxLat, centerLng);
    assert.ok(edgeDistMeters > radiusKm * 1000);
  }

  // Known Salt Lake Sector V point (~0.9 km from default center)
  const sectorVDist = calculateHaversineDistance(22.5735, 88.4331, 22.5804, 88.4378);
  assert.ok(sectorVDist > 700 && sectorVDist < 1200, `Expected ~900m, got ${sectorVDist}`);
});

test("resolveNcrbUnitForLocation maps Salt Lake, Barasat, and Kolkata to exact NCRB reporting units", () => {
  assert.equal(resolveNcrbUnitForLocation("Salt Lake, Sector V, Kolkata"), "Bidhannagar PC");
  assert.equal(resolveNcrbUnitForLocation("New Town Action Area I"), "Bidhannagar PC");
  assert.equal(resolveNcrbUnitForLocation("Barasat Station"), "North 24 Parganas");
  assert.equal(resolveNcrbUnitForLocation("Park Street, Kolkata"), "Kolkata");
  assert.equal(resolveNcrbUnitForLocation(undefined), undefined);
});

test("getCommunitySafetyContext handles invalid coordinates gracefully without throwing", async () => {
  const res = await getCommunitySafetyContext({ lat: Number.NaN, lng: Number.POSITIVE_INFINITY, radiusKm: 3 });
  assert.equal(res.activeHazardsCount, 0);
  assert.deepEqual(res.evaluatedReports, []);
  assert.ok(res.diagnostics);
});

test("getCommunitySafetyContext returns structured diagnostics for 3km and 5km queries", async () => {
  const res3km = await getCommunitySafetyContext({ lat: 22.5735, lng: 88.4331, radiusKm: 3 });
  assert.ok(res3km.diagnostics, "Expected diagnostics summary");
  assert.equal(res3km.diagnostics.radiusKm, 3);
  assert.equal(res3km.diagnostics.timeWindowHours, 90 * 24);
  assert.ok(Array.isArray(res3km.mapMarkers));
  assert.ok(Array.isArray(res3km.nearbyInsights));

  const res5km = await getCommunitySafetyContext({ lat: 22.5735, lng: 88.4331, radiusKm: 5 });
  assert.ok(res5km.diagnostics);
  assert.equal(res5km.diagnostics.radiusKm, 5);
  assert.ok(res5km.activeHazardsCount >= res3km.activeHazardsCount);
});

test("executeGetNcrbHistoricalIntelligence supports unitType and district filters without throwing", async () => {
  const commSummary = await executeGetNcrbHistoricalIntelligence({ unitType: "Commissionerate" });
  assert.ok(Array.isArray(commSummary.availableUnitTypes));
  assert.ok(Array.isArray(commSummary.districtComparison));

  const bidhannagarSummary = await executeGetNcrbHistoricalIntelligence({ district: "Bidhannagar PC" });
  assert.ok(Array.isArray(bidhannagarSummary.districtComparison));
  assert.equal(typeof bidhannagarSummary.totalReportedCases, "number");
  assert.ok(bidhannagarSummary.singleYearNote.includes("2024"));
});
