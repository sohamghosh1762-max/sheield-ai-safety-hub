import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { computeSafetyRiskML, fetchModelEvaluationMetrics } from "../ml-service.server.ts";

test("ML Service - Predicts safety risk with genuine model inference", async (t) => {
  const modelPath = path.join(process.cwd(), "backend", "ml", "models", "safety_risk_model.joblib");
  if (!fs.existsSync(modelPath)) {
    t.skip("Production model artifact not present in CI (MODEL_ARTIFACT_URL not configured)");
    return;
  }
  const result = await computeSafetyRiskML({
    crime_rate_benchmark: 86.5,
    crimes_against_women_rate: 39.6,
    hour_of_day: 14,
    is_night: 0,
    weather_severity: 0.0,
    visibility_km: 10.0,
    precipitation_prob: 0.0,
    traffic_congestion_level: 0.3,
    lighting_score: 85.0,
    crowd_density_score: 60.0,
    nearby_active_hazards: 0,
    nearby_critical_incidents: 0,
    safe_havens_proximity_km: 0.5,
    transport_hubs_proximity_km: 0.4,
  });

  assert.ok(result);
  assert.ok(["Low", "Moderate", "High", "Critical"].includes(result.predicted_risk_level));
  assert.ok(result.numerical_risk_score >= 0 && result.numerical_risk_score <= 100);
  assert.ok(result.safety_score >= 0 && result.safety_score <= 100);
  assert.ok(result.confidence !== null && result.confidence >= 0.0 && result.confidence <= 1.0);
  assert.ok(Array.isArray(result.contributing_factors));
  assert.ok(typeof result.explainable_summary === "string");
  assert.equal(result.is_genuine_ml, true);
});

test("ML Service - Higher risk scenario correctly triggers elevated classification", async () => {
  const result = await computeSafetyRiskML({
    crime_rate_benchmark: 1444.7,
    crimes_against_women_rate: 87.3,
    hour_of_day: 23,
    is_night: 1,
    weather_severity: 0.8,
    visibility_km: 2.0,
    precipitation_prob: 80.0,
    traffic_congestion_level: 0.8,
    lighting_score: 25.0,
    crowd_density_score: 15.0,
    nearby_active_hazards: 3,
    nearby_critical_incidents: 1,
    safe_havens_proximity_km: 4.5,
    transport_hubs_proximity_km: 3.2,
  });

  assert.ok(["High", "Critical"].includes(result.predicted_risk_level));
  assert.ok(result.numerical_risk_score >= 60);
});

test("ML Service - Retrieves evaluation metrics from trained artifact", async () => {
  const metrics = await fetchModelEvaluationMetrics();
  assert.ok(metrics);
  if (metrics.evaluation_metrics) {
    assert.ok(metrics.evaluation_metrics.accuracy >= 0.75);
    assert.ok(metrics.evaluation_metrics.f1_weighted >= 0.75);
    assert.equal(metrics.model_version, "v1.0.0-rf-ensemble");
  }
});

test("ML Service - Fallback mode transparently reports rule-based index with null confidence", async () => {
  const fallbackResult = await computeSafetyRiskML(
    {
      crime_rate_benchmark: 86.5,
      hour_of_day: 23,
      is_night: 1,
      lighting_score: 40.0,
      nearby_active_hazards: 1,
      nearby_critical_incidents: 0,
    },
    null,
    { forceFallback: true },
  );

  assert.ok(fallbackResult);
  assert.equal(fallbackResult.is_genuine_ml, false);
  assert.equal(fallbackResult.assessment_method, "RULE_BASED_EVIDENCE_INDEX");
  assert.equal(fallbackResult.inference_status, "MODEL_INFERENCE_DISABLED");
  assert.equal(fallbackResult.confidence, null); // Honest: no fabricated confidence
  assert.ok(fallbackResult.numerical_risk_score >= 0 && fallbackResult.numerical_risk_score <= 100);
  assert.ok(fallbackResult.safety_score >= 0 && fallbackResult.safety_score <= 100);
  assert.ok(typeof fallbackResult.explainable_summary === "string");
  assert.ok(fallbackResult.governance_reason?.includes("Production XGBoost inference is disabled"));
});
