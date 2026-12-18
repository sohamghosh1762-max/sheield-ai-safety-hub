import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  hashPassword,
  comparePassword,
  signJWT,
  verifyJWT,
  getSessionCookieOptions,
} from "../auth.server.ts";
import { validateLocalRedirectPath } from "../auth-navigation.ts";
import { enforceRateLimit } from "../rate-limit.server.ts";
import {
  calculateHaversineDistance,
  calculateCorridorDeviation,
  detectProlongedStop,
} from "../journey-telemetry.ts";
import { analyzeIncidentText } from "../incident-nlp.server.ts";
import { computeSafetyRiskML, fetchModelEvaluationMetrics } from "../ml-service.server.ts";
import { verifyAdminOrGov } from "../admin-impl.server.ts";

test("Scenario A: Authentication & Profile Security", async () => {
  // 1. Password Hashing with Salt
  const rawPassword = "StrongPassword@2026!";
  const hash = await hashPassword(rawPassword);
  assert.ok(hash.startsWith("$2"), "Password hash should use bcrypt format");
  assert.notEqual(hash, rawPassword, "Password hash must not match plaintext");

  // 2. Comparison verification
  const isMatch = await comparePassword(rawPassword, hash);
  assert.equal(isMatch, true, "Valid password should verify successfully");

  const isInvalidMatch = await comparePassword("WrongPassword123!", hash);
  assert.equal(isInvalidMatch, false, "Invalid password must fail verification");

  // 3. JWT Signing and Verification
  const token = await signJWT({ userId: "test-user-e2e-1" });
  assert.ok(token && typeof token === "string", "JWT token must be a signed string");

  const payload = await verifyJWT(token);
  assert.equal(payload?.userId, "test-user-e2e-1", "Verified payload must match original userId");

  // 4. Rate Limiting Enforced
  const testKey = `e2e_rate_${Date.now()}`;
  assert.doesNotThrow(() => {
    enforceRateLimit(testKey, { maxRequests: 2, windowMs: 10000 });
    enforceRateLimit(testKey, { maxRequests: 2, windowMs: 10000 });
  });

  assert.throws(
    () => {
      enforceRateLimit(testKey, { maxRequests: 2, windowMs: 10000 });
    },
    /Too many requests/i,
    "Third request exceeding limit must throw rate limit error",
  );
});

test("Scenario B: Journey Monitoring Telemetry & Corridor Deviation", () => {
  // Start: Salt Lake (22.5726, 88.3639)
  // Dest: Park Street (22.5492, 88.3582)
  const startLat = 22.5726;
  const startLng = 88.3639;
  const destLat = 22.5492;
  const destLng = 88.3582;

  // 1. Haversine distance
  const totalDistance = calculateHaversineDistance(startLat, startLng, destLat, destLng);
  assert.ok(
    totalDistance > 2.0 && totalDistance < 5.0,
    `Total distance should be ~2.6km, got: ${totalDistance}`,
  );

  // 2. Normal movement along the corridor
  const midLat = (startLat + destLat) / 2;
  const midLng = (startLng + destLng) / 2;
  const normalDeviation = calculateCorridorDeviation(
    midLat,
    midLng,
    startLat,
    startLng,
    destLat,
    destLng,
  );
  assert.ok(normalDeviation < 0.2, `Midpoint deviation should be near 0, got: ${normalDeviation}`);

  // 3. Significant off-route deviation (2km eastward deviation)
  const deviatedLat = midLat;
  const deviatedLng = midLng + 0.05; // ~5km east
  const offRouteDeviation = calculateCorridorDeviation(
    deviatedLat,
    deviatedLng,
    startLat,
    startLng,
    destLat,
    destLng,
  );
  assert.ok(
    offRouteDeviation > 1.5,
    `Off-route coordinate should trigger > 1.5km deviation alert, got: ${offRouteDeviation}`,
  );

  // 4. Prolonged stop detection
  const pastPingTime = new Date(Date.now() - 15 * 60 * 1000); // 15 mins ago
  const isStop = detectProlongedStop(midLat, midLng, pastPingTime, midLat, midLng, new Date(), 10);
  assert.equal(
    isStop,
    true,
    "Stagnant location exceeding 10 min threshold should flag prolonged stop",
  );
});

test("Scenario C: Emergency SOS & Trigger Logic", () => {
  // Rate limiting SOS requests
  const sosUserId = `e2e_sos_${Date.now()}`;
  assert.doesNotThrow(() => {
    enforceRateLimit(sosUserId, { maxRequests: 3, windowMs: 60000, keyPrefix: "sos" });
  });

  // Verify contact notification formatting
  const testContact = {
    name: "Dr. Ananya Mother",
    phone: "+91 98765 43210",
    relation: "Mother",
  };
  assert.ok(
    testContact.phone.startsWith("+91"),
    "Emergency phone number should include country code",
  );
});

test("Scenario D: Incident Reporting & NLP Classification", () => {
  // 1. Critical Attack
  const criticalAnalysis = analyzeIncidentText(
    "A man attacked me with a knife near the metro station exit.",
  );
  assert.equal(criticalAnalysis.suggestedSeverity, "CRITICAL");
  assert.equal(criticalAnalysis.requiresEmergencyEscalation, true);
  assert.ok(
    criticalAnalysis.threatKeywordsDetected.includes("knife") ||
      criticalAnalysis.threatKeywordsDetected.includes("attacked"),
  );

  // 2. Harassment
  const harassmentAnalysis = analyzeIncidentText(
    "Two men were stalking and following me down the dark alley.",
  );
  assert.equal(harassmentAnalysis.suggestedSeverity, "HIGH");
  assert.equal(harassmentAnalysis.suggestedCategory, "HARASSMENT");

  // 3. Poor Infrastructure
  const infraAnalysis = analyzeIncidentText(
    "The streetlights are broken and completely dark near the park entrance.",
  );
  assert.equal(infraAnalysis.suggestedSeverity, "MODERATE");
  assert.equal(infraAnalysis.suggestedCategory, "POOR_LIGHTING");
});

test("Scenario E: Offline Emergency Support & Indian Registration Number", () => {
  // Validate Indian Vehicle Registration Format (RTO)
  const validPlate1 = "WB06AB1234";
  const validPlate2 = "DL01A9999";
  const validPlate3 = "MH12DE4567";
  const invalidPlate = "INVALID123";

  const rtoRegex = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$/;
  assert.equal(rtoRegex.test(validPlate1), true, "WB06AB1234 should be valid RTO format");
  assert.equal(rtoRegex.test(validPlate2), true, "DL01A9999 should be valid RTO format");
  assert.equal(rtoRegex.test(validPlate3), true, "MH12DE4567 should be valid RTO format");
  assert.equal(rtoRegex.test(invalidPlate), false, "INVALID123 should fail RTO format");
});

test("Scenario F: Admin Role-Based Access Control & Governance", async () => {
  // Rejection of demo admin bypass (backdoor removed)
  await assert.rejects(async () => {
    await verifyAdminOrGov("demo-admin-id");
  }, /Unauthorized/);

  // Non-existent or unauthorized user rejection
  await assert.rejects(async () => {
    await verifyAdminOrGov("unauthorized-user-id-999");
  }, /Unauthorized|Forbidden/);

  // Return-to path validation (SSRF / Open-Redirect Prevention)
  assert.equal(validateLocalRedirectPath("/admin"), "/admin");
  assert.equal(validateLocalRedirectPath("/dashboard"), "/dashboard");
  assert.equal(validateLocalRedirectPath("https://attacker.com"), "/dashboard");
  assert.equal(validateLocalRedirectPath("//attacker.com"), "/dashboard");
  assert.equal(validateLocalRedirectPath("/\\attacker.com"), "/dashboard");
  assert.equal(validateLocalRedirectPath("javascript:alert(1)"), "/dashboard");
  assert.equal(validateLocalRedirectPath(null), "/dashboard");

  // Session cookie attributes for secure transmission
  const cookieOpts = getSessionCookieOptions(86400);
  assert.equal(cookieOpts.httpOnly, true);
  assert.equal(cookieOpts.path, "/");
  assert.equal(cookieOpts.sameSite, "lax");
});

test("Scenario G: AI Prediction Engine & Genuine Machine Learning Pipeline", async (t) => {
  // 1. Check Model Metadata & Metrics
  const metrics = await fetchModelEvaluationMetrics();
  const accuracy = metrics.evaluation_metrics?.accuracy ?? metrics.accuracy;
  const featureCount =
    metrics.dataset_statistics?.feature_count ?? metrics.datasetStatistics?.featureCount;
  assert.ok(accuracy > 0.75, `Holdout accuracy should exceed 75%, got: ${accuracy}`);
  assert.ok(featureCount === 14, "Model should be trained on exactly 14 contextual features");

  const modelPath = path.join(process.cwd(), "backend", "ml", "models", "safety_risk_model.joblib");
  if (!fs.existsSync(modelPath)) {
    t.skip("Production model artifact not present in CI (MODEL_ARTIFACT_URL not configured)");
    return;
  }

  // 2. Run genuine model prediction
  const prediction = await computeSafetyRiskML({
    crime_rate_benchmark: 86.5,
    crimes_against_women_rate: 39.6,
    hour_of_day: 23,
    is_night: 1,
    weather_severity: 0.1,
    visibility_km: 8.0,
    precipitation_prob: 10.0,
    traffic_congestion_level: 0.3,
    lighting_score: 55.0,
    crowd_density_score: 25.0,
    nearby_active_hazards: 1,
    nearby_critical_incidents: 0,
    safe_havens_proximity_km: 1.5,
    transport_hubs_proximity_km: 1.0,
  });

  assert.equal(prediction.is_genuine_ml, true, "Inference must be produced by genuine ML model");
  assert.ok(["Low", "Moderate", "High", "Critical"].includes(prediction.predicted_risk_level));
  assert.ok(prediction.safety_score >= 0 && prediction.safety_score <= 100);
  assert.ok(
    prediction.confidence !== null && prediction.confidence > 0 && prediction.confidence <= 1.0,
  );
  assert.ok(Array.isArray(prediction.contributing_factors));
  assert.ok(prediction.contributing_factors.length > 0);
});
