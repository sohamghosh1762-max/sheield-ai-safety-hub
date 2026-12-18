import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { getHistoricalCrimeContext } from "../safety-historical-crime.ts";
import { calculateContextualSafetyScore } from "../safety-scoring-engine.ts";
import { computeSafetyRiskML } from "../ml-service.server.ts";
import { DEFAULT_SAFETY_FACTOR_WEIGHTS } from "../safety-intelligence.server.ts";
import type { CurrentConditionData } from "../safety-intelligence-types.ts";

describe("Safety Intelligence & XGBoost Pipeline Governance Audit", () => {
  const rootDir = process.cwd();

  it("1. Empirical Data Audit - Distinguishes genuine NCRB benchmark from synthetic commute noise", () => {
    const ncrbPath = path.join(
      rootDir,
      "backend",
      "data",
      "datasets",
      "crime_records",
      "ncrb_urban_safety_benchmark.csv",
    );
    const commutePath = path.join(
      rootDir,
      "backend",
      "data",
      "datasets",
      "historical_safety",
      "contextual_commute_incidents.csv",
    );

    // Verify local raw CSVs when present (excluded from GitHub via .gitignore in CI)
    if (fs.existsSync(ncrbPath) && fs.existsSync(commutePath)) {
      const ncrbContent = fs.readFileSync(ncrbPath, "utf-8");
      const ncrbLines = ncrbContent.trim().split("\n");
      // Header + 15 data rows
      assert.strictEqual(ncrbLines.length, 16, "NCRB dataset contains exactly 15 empirical rows");
    }

    // Verify dataset loader generator exists and is documented as synthetic
    const loaderPath = path.join(rootDir, "backend", "ml", "dataset_loader.py");
    const loaderCode = fs.readFileSync(loaderPath, "utf-8");
    assert.ok(
      loaderCode.includes("def generate_foundational_dataset"),
      "Foundational commute generator identified in dataset_loader.py",
    );
    assert.ok(
      loaderCode.includes("np.random"),
      "Generator relies on synthetic random distributions",
    );
  });

  it("2. XGBoost Audit Report & Feature Manifest - Rejects synthetic training and disables production ML", () => {
    const reportPath = path.join(rootDir, "backend", "ml", "models", "xgboost_audit_report.json");
    const manifestPath = path.join(
      rootDir,
      "backend",
      "ml",
      "models",
      "xgboost_feature_manifest.json",
    );

    assert.ok(fs.existsSync(reportPath), "xgboost_audit_report.json must be serialized");
    assert.ok(fs.existsSync(manifestPath), "xgboost_feature_manifest.json must be serialized");

    const report = JSON.parse(fs.readFileSync(reportPath, "utf-8"));
    const task = report.task_specification;

    assert.strictEqual(
      task.task_name,
      "District-Level Annual Violent Crime Rate Regression",
      "Task name matches defensible formulation",
    );
    assert.strictEqual(
      task.target_variable,
      "next_period_violent_crime_rate_per_lakh",
      "Target is continuous next-year rate per lakh",
    );
    assert.strictEqual(
      task.prediction_horizon,
      "1 Year (t+1 annual evaluation)",
      "Annual evaluation horizon",
    );
    assert.strictEqual(
      task.geographic_unit,
      "Administrative District / Metropolitan Area",
      "Geographic resolution is district/metro",
    );

    // Persistence baseline validation
    const persistence = task.baseline_evaluation.persistence_baseline;
    assert.ok(typeof persistence.mae === "number", "Persistence baseline MAE computed");
    assert.strictEqual(persistence.mae, 13.78, "Persistence baseline MAE matches empirical delta");

    // Governance & production safety decision
    assert.strictEqual(
      task.production_status.is_production_enabled,
      false,
      "Production ML inference must be disabled due to N < 100",
    );
    assert.strictEqual(
      task.production_status.status,
      "MODEL_INFERENCE_DISABLED",
      "Explicit status indicates model inference disabled",
    );
    assert.ok(
      task.production_status.decision_reason.includes("below the minimum threshold of 100"),
      "Explicit reason states sample size below required 100 records",
    );
  });

  it("3. Strict District Separation - Belgharia & Barasat resolve to North 24 Parganas, NOT Kolkata metro", async () => {
    // Belgharia coordinates
    const belghariaResult = await getHistoricalCrimeContext({
      locationName: "Belgharia, Kamarhati",
      lat: 22.6598,
      lng: 88.3853,
    });

    assert.strictEqual(
      belghariaResult.matchedEntity,
      "North 24 Parganas",
      "Belgharia resolves to North 24 Parganas",
    );
    assert.strictEqual(
      belghariaResult.geographicLevel,
      "DISTRICT",
      "Belgharia resolves at DISTRICT resolution",
    );
    assert.strictEqual(
      belghariaResult.ratePerLakh,
      97.2,
      "Belgharia receives North 24 Parganas district rate (97.2), not Kolkata (86.5)",
    );

    // Barasat coordinates
    const barasatResult = await getHistoricalCrimeContext({
      locationName: "Barasat",
      lat: 22.7247,
      lng: 88.4812,
    });

    assert.strictEqual(
      barasatResult.matchedEntity,
      "North 24 Parganas",
      "Barasat resolves to North 24 Parganas",
    );
    assert.strictEqual(
      barasatResult.geographicLevel,
      "DISTRICT",
      "Barasat resolves at DISTRICT resolution",
    );

    // Kolkata Core coordinates
    const kolkataResult = await getHistoricalCrimeContext({
      locationName: "Park Street, Kolkata",
      lat: 22.5532,
      lng: 88.3516,
    });

    assert.strictEqual(
      kolkataResult.matchedEntity,
      "Kolkata",
      "Park Street resolves to Kolkata core",
    );
    assert.strictEqual(
      kolkataResult.geographicLevel,
      "METROPOLITAN",
      "Kolkata core resolves at METROPOLITAN resolution",
    );
    assert.strictEqual(
      kolkataResult.ratePerLakh,
      86.5,
      "Kolkata core receives Kolkata metropolitan rate (86.5)",
    );
  });

  it("4. Baseline Factor Defaults - Baseline weights have null values and unavailable status", () => {
    for (const factor of DEFAULT_SAFETY_FACTOR_WEIGHTS) {
      assert.strictEqual(
        factor.value,
        null,
        `Factor ${factor.id} must have null initial value (no invented 77-85 defaults)`,
      );
      assert.strictEqual(
        factor.contribution,
        null,
        `Factor ${factor.id} must have null initial contribution`,
      );
      assert.strictEqual(
        factor.availability,
        "unavailable",
        `Factor ${factor.id} must be unavailable until evaluated`,
      );
    }
  });

  it("5. Area Safety Assessment - Transparently labels Rule-Based Evidence Index with coverage and formula", () => {
    const mockWeather: CurrentConditionData = {
      temperature: 28,
      conditionText: "Clear sky",
      weatherCode: 0,
      iconName: "sun",
      rainChance: "0% rain chance",
      rainProbability: 0,
      visibility: "> 10 km",
      visibilityMeters: 10000,
      traffic: "Live traffic data unavailable",
      trafficStatus: "unavailable",
      trafficProvider: "None",
      updatedAgo: "Updated just now",
      fetchedAt: new Date().toISOString(),
      observedAt: new Date().toISOString(),
      availability: "available",
      provider: "Open-Meteo",
    };

    const mockHistoricalCrime = {
      availability: "available" as const,
      geographicLevel: "DISTRICT" as const,
      matchedEntity: "North 24 Parganas",
      stateUt: "West Bengal",
      reportingYear: 2022,
      baselineScore: 74.2,
      violentCrimeCount: 4820,
      crimesAgainstWomenCount: 3610,
      ratePerLakh: 97.2,
      sourceAttribution: "NCRB Crime in India 2022 District Profiles",
      explanation: "Evaluated from district records.",
      limitations: ["District aggregate resolution"],
    };

    const mockCommunity = {
      availability: "available" as const,
      totalReportsInArea: 3,
      communitySafetyIndex: 78,
      activeHazardsCount: 1,
      verifiedHazardsCount: 1,
      unverifiedHazardsCount: 0,
      lightingIssuesCount: 0,
      transitIssuesCount: 0,
      safeHavensCount: 2,
      resolvedCount: 1,
      nearbyInsights: [],
      mapMarkers: [],
      evaluatedReports: [],
      explanation: "Verified community reports within 1km radius.",
      limitations: ["Voluntary commuter submissions"],
    };

    const result = calculateContextualSafetyScore({
      locationName: "Belgharia",
      latitude: 22.6598,
      longitude: 88.3853,
      historicalCrime: mockHistoricalCrime,
      communityContext: mockCommunity,
      environmentalConditions: mockWeather,
    });

    const assessment = result.areaAssessment;
    assert.strictEqual(
      assessment.assessmentMethod,
      "RULE_BASED_EVIDENCE_INDEX",
      "Assessment method must be RULE_BASED_EVIDENCE_INDEX",
    );
    assert.ok(
      typeof assessment.coveragePercentage === "number",
      "Coverage percentage is calculated",
    );
    assert.ok(
      assessment.coveragePercentage >= 50,
      "Historical + community + weather provides >= 50% factor coverage",
    );
    assert.ok(
      assessment.supportingText.includes("NCRB 2022 district records (North 24 Parganas)"),
      "Supporting text explicitly cites NCRB 2022 district records for North 24 Parganas",
    );
    assert.ok(
      assessment.formulaDescription?.includes("Renormalized weighted sum"),
      "Formula description clearly documents calculation",
    );
  });

  it("6. Evidence-Based Key Insights - Self-describing insights with calculation method and spatial coverage", () => {
    const mockWeather: CurrentConditionData = {
      temperature: 28,
      conditionText: "Clear sky",
      weatherCode: 0,
      iconName: "sun",
      rainChance: "0% rain chance",
      rainProbability: 0,
      visibility: "> 10 km",
      visibilityMeters: 10000,
      traffic: "Live traffic data unavailable",
      trafficStatus: "unavailable",
      trafficProvider: "None",
      updatedAgo: "Updated just now",
      fetchedAt: new Date().toISOString(),
      observedAt: new Date().toISOString(),
      availability: "available",
      provider: "Open-Meteo",
    };

    const mockHistorical = {
      availability: "available" as const,
      geographicLevel: "DISTRICT" as const,
      matchedEntity: "North 24 Parganas",
      stateUt: "West Bengal",
      reportingYear: 2022,
      baselineScore: 74.2,
      violentCrimeCount: 4820,
      crimesAgainstWomenCount: 3610,
      ratePerLakh: 97.2,
      sourceAttribution: "NCRB 2022",
      explanation: "District benchmark",
      limitations: ["District level"],
    };

    const mockCommunity = {
      availability: "available" as const,
      totalReportsInArea: 2,
      communitySafetyIndex: 80,
      activeHazardsCount: 0,
      verifiedHazardsCount: 0,
      unverifiedHazardsCount: 0,
      lightingIssuesCount: 0,
      transitIssuesCount: 0,
      safeHavensCount: 1,
      resolvedCount: 0,
      nearbyInsights: [],
      mapMarkers: [],
      evaluatedReports: [],
      explanation: "Clean corridor",
      limitations: ["Absence of reports is not proof of safety"],
    };

    const result = calculateContextualSafetyScore({
      locationName: "Barasat",
      latitude: 22.7247,
      longitude: 88.4812,
      historicalCrime: mockHistorical,
      communityContext: mockCommunity,
      environmentalConditions: mockWeather,
    });

    for (const insight of result.keyInsights) {
      assert.ok(
        insight.calculationMethod,
        `Insight ${insight.id} must include explicit calculationMethod`,
      );
      assert.ok(
        insight.geographicCoverage,
        `Insight ${insight.id} must include geographicCoverage`,
      );
      assert.ok(insight.dateRange, `Insight ${insight.id} must include dateRange`);
      assert.ok(
        typeof insight.matchedCount === "number",
        `Insight ${insight.id} must include numeric matchedCount`,
      );
      // Ensure daylight insight does NOT claim commercial activity without measurement
      if (insight.id === "ki-daylight-activity") {
        assert.ok(
          !insight.title.includes("Commercial Activity"),
          "Daylight insight must not assert commercial activity without measurement",
        );
        assert.ok(
          insight.description.includes("unmeasured"),
          "Daylight insight notes that street surveillance is unmeasured",
        );
      }
    }
  });

  it("7. Server ML Inference Guard - Returns honest status with no fake confidence or ML claims", async () => {
    const mlResult = await computeSafetyRiskML(
      {
        crime_rate_benchmark: 97.2,
        latitude: 22.6598,
        longitude: 88.3853,
        location_name: "Belgharia",
      },
      null,
      { forceFallback: true },
    );

    assert.strictEqual(mlResult.is_genuine_ml, false, "Fallback does not claim genuine ML");
    assert.strictEqual(mlResult.confidence, null, "No fake confidence percentage manufactured");
    assert.strictEqual(
      mlResult.assessment_method,
      "RULE_BASED_EVIDENCE_INDEX",
      "Assessment method transparently reported as rule-based",
    );
    assert.strictEqual(
      mlResult.inference_status,
      "MODEL_INFERENCE_DISABLED",
      "Inference status explicitly reports MODEL_INFERENCE_DISABLED",
    );
    assert.ok(
      mlResult.governance_reason?.includes("threshold of 100") ||
        mlResult.governance_reason?.includes("100"),
      "Governance reason cites N < 100 threshold",
    );
  });
});
