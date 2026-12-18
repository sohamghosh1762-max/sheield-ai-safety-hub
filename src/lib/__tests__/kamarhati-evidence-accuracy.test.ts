import test from "node:test";
import assert from "node:assert/strict";
import { calculateContextualSafetyScore } from "../safety-scoring-engine.ts";
import { getHistoricalCrimeContext } from "../safety-historical-crime.ts";
import type { CurrentConditionData } from "../safety-intelligence-types.ts";
import type { CommunitySafetyContextResult } from "../safety-community-context.ts";

const mockWeather: CurrentConditionData = {
  temperature: 22,
  conditionText: "Clear sky",
  weatherCode: 0,
  iconName: "sun",
  rainChance: "0%",
  rainProbability: 0,
  visibility: "10 km",
  visibilityMeters: 10000,
  traffic: "Unavailable",
  trafficStatus: "unavailable",
  trafficProvider: "Unconfigured",
  updatedAgo: "Just now",
  fetchedAt: new Date().toISOString(),
  observedAt: new Date().toISOString(),
  availability: "available",
  provider: "Open-Meteo",
};

const emptyCommunity: CommunitySafetyContextResult = {
  availability: "available",
  totalReportsInArea: 0,
  activeHazardsCount: 0,
  verifiedHazardsCount: 0,
  unverifiedHazardsCount: 0,
  resolvedCount: 0,
  safeHavensCount: 0,
  lightingIssuesCount: 0,
  transitIssuesCount: 0,
  communitySafetyIndex: 0,
  evaluatedReports: [],
  nearbyInsights: [],
  mapMarkers: [],
  explanation: "No nearby points",
  limitations: [],
  sourceHealth: {
    community: "available",
    news: "available",
    safeZones: "available",
    transit: "available",
  },
};

test("40% evidence coverage (NCRB 30% + Weather 10%) is rejected as Data Insufficient instead of 77/100", () => {
  const result = calculateContextualSafetyScore({
    locationName: "Kamarhati, North 24 Parganas",
    latitude: 22.671,
    longitude: 88.3747,
    historicalCrime: {
      availability: "available",
      geographicLevel: "DISTRICT",
      matchedEntity: "Barrackpore PC (Commissionerate)",
      stateUt: "West Bengal",
      reportingYear: 2024,
      baselineScore: 74.2,
      violentCrimeCount: 4820,
      crimesAgainstWomenCount: 3610,
      ratePerLakh: null,
      sourceAttribution: "NCRB 2024 (West Bengal) • Commissionerate: Barrackpur PC",
      explanation: "NCRB 2024 Commissionerate records",
      limitations: [],
    },
    communityContext: emptyCommunity,
    environmentalConditions: mockWeather,
  });

  assert.equal(result.areaAssessment.score, null);
  assert.equal(result.areaAssessment.status, "Data Insufficient");
  assert.equal(result.areaAssessment.coveragePercentage, 40);
  assert.equal(result.areaAssessment.assessmentMethod, "UNAVAILABLE");
});

test("Zero local reports produces unknown hazard state rather than 'Zero active hazards' or 'Lower incident density'", () => {
  const result = calculateContextualSafetyScore({
    locationName: "Kamarhati",
    latitude: 22.671,
    longitude: 88.3747,
    historicalCrime: {
      availability: "available",
      geographicLevel: "DISTRICT",
      matchedEntity: "Barrackpore PC (Commissionerate)",
      stateUt: "West Bengal",
      reportingYear: 2024,
      baselineScore: 74.2,
      violentCrimeCount: 4820,
      crimesAgainstWomenCount: 3610,
      ratePerLakh: null,
      sourceAttribution: "NCRB 2024",
      explanation: "NCRB 2024",
      limitations: [],
    },
    communityContext: {
      ...emptyCommunity,
      totalReportsInArea: 5,
      safeHavensCount: 2,
      lightingIssuesCount: 1, // gives 40 + 20 = 60% coverage so insights render
      communitySafetyIndex: 82,
    },
    environmentalConditions: mockWeather,
  });

  const lowerDensityInsight = result.keyInsights.find((k) =>
    k.text.toLowerCase().includes("lower incident density"),
  );
  assert.equal(lowerDensityInsight, undefined, "Must not claim lower incident density when ratePerLakh is null");

  const zeroCommunityResult = calculateContextualSafetyScore({
    locationName: "Kamarhati",
    latitude: 22.671,
    longitude: 88.3747,
    historicalCrime: {
      availability: "available",
      geographicLevel: "DISTRICT",
      matchedEntity: "Barrackpore PC",
      stateUt: "West Bengal",
      reportingYear: 2024,
      baselineScore: 74.2,
      violentCrimeCount: 100,
      crimesAgainstWomenCount: 50,
      ratePerLakh: null,
      sourceAttribution: "NCRB 2024",
      explanation: "NCRB 2024",
      limitations: [],
    },
    communityContext: {
      ...emptyCommunity,
      totalReportsInArea: 0,
      lightingIssuesCount: 1,
      transitIssuesCount: 1, // 30 + 20 + 15 + 10 = 75%
    },
    environmentalConditions: mockWeather,
  });

  const hazardInsight = zeroCommunityResult.keyInsights.find(
    (k) => k.id === "ki-community-unknown" || k.id === "ki-community-clean",
  );
  assert.ok(hazardInsight);
  assert.equal(
    hazardInsight.text,
    "No verified hazard records available. Hazard status is unknown.",
  );
});

test("getHistoricalCrimeContext resolves Kamarhati cleanly without throwing", async () => {
  const hc = await getHistoricalCrimeContext({
    locationName: "Kamarhati",
    lat: 22.671,
    lng: 88.3747,
  });
  assert.equal(hc.availability, "available");
  assert.ok(hc.reportingYear === 2024 || hc.reportingYear === 2022);
});
