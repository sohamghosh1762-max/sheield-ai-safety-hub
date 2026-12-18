import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDeterministicRouteExplanation,
  generateRouteExplanation,
} from "../openrouter.server.ts";
import { executeGetXgboostModelStatus } from "../safety-intelligence-xgboost.server.ts";

test("XGBoost model status reports AWAITING_DATASET honestly when untrained", async () => {
  const status = await executeGetXgboostModelStatus();
  assert.equal(status.model_available, false);
  assert.equal(status.status, "AWAITING_DATASET");
  assert.ok(status.feature_columns.includes("historical_crime_count"));
  assert.ok(status.message.includes("Machine-learning predictions are currently unavailable"));
});

test("OpenRouter explanation falls back deterministically when OPENROUTER_API_KEY is absent", async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;

  try {
    const ctx = {
      origin: "Belgharia",
      destination: "Barasat",
      modelAvailable: false,
      modelVersion: null,
      routes: [
        {
          name: "Primary Route",
          distanceKm: 13.4,
          durationMinutes: 32,
          matchedIncidentCount: 1,
          riskStatus: "Moderate",
          dataCoverage: "Verified Incidents & Context",
        },
        {
          name: "Alternative Route 1",
          distanceKm: 14.2,
          durationMinutes: 35,
          matchedIncidentCount: 0,
          riskStatus: "Fewer reported incidents",
          dataCoverage: "Verified Incidents & Context",
        },
      ],
      recommendation:
        "Based on currently available verified records and route conditions, this alternative has fewer observed risk indicators.",
    };

    const res = await generateRouteExplanation(ctx);
    assert.equal(res.provider, "deterministic");
    assert.ok(res.explanation.includes("Belgharia"));
    assert.ok(res.explanation.includes("Barasat"));
    assert.ok(res.explanation.includes("Machine-learning predictions are currently unavailable"));

    const det = buildDeterministicRouteExplanation(ctx);
    assert.equal(res.explanation, det);
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
});
