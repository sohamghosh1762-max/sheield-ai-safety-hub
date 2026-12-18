import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NewsClassifierWorkerManager } from "../news-worker.server.ts";
import { inspectRiskModelLifecycle, computeSafetyRiskML } from "../ml-service.server.ts";
import { resolvePythonExecutable } from "../env.server.ts";

test("Risk Model Lifecycle - Inspects registry, verifies SHA-256, and blocks EXPERIMENTAL from production", async () => {
  const check = await inspectRiskModelLifecycle();
  const modelPath = path.join(process.cwd(), "backend", "ml", "models", "safety_risk_model.joblib");
  if (fs.existsSync(modelPath)) {
    assert.equal(check.checksumVerified, true, "Artifact SHA-256 must match model_registry.json");
  }
  assert.equal(check.lifecycleState, "EXPERIMENTAL");
  assert.equal(
    check.allowedForProduction,
    false,
    "EXPERIMENTAL synthetic model must never be marked production-approved",
  );

  const fallback = await computeSafetyRiskML(
    { hour_of_day: 23, is_night: 1, lighting_score: 30 },
    null,
    { forceFallback: true },
  );
  assert.equal(fallback.is_genuine_ml, false);
  assert.equal(fallback.prediction_mode, "RULE_BASED_FALLBACK");
  assert.equal(fallback.model_lifecycle_state, "EXPERIMENTAL");
  assert.equal(fallback.can_trigger_automated_safety_action, false);
});

test("News Worker - Persistent NDJSON handshake, concurrent predictions, oversized guard, and shutdown", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sheield-worker-test-"));
  const fixtureModel = path.join(tmpDir, "fixture_model.joblib");
  const pythonBin = resolvePythonExecutable();

  try {
    const buildPy = `
import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion
texts = [
    "Woman harassed near Salt Lake bus stop FIR lodged",
    "High court sentences accused in 2018 trial",
    "State launches 24/7 women helpline 1090",
    "Safety tips for late night public transit commuters",
    "NCRB annual crime report published",
    "Cricket match at Eden Gardens Sunday",
    "Brief police report received",
] * 2
labels = [
    "RELEVANT_INCIDENT","HISTORICAL_CASE","POLICY_LEGAL",
    "GENERAL_ADVICE","STATISTICS_REPORT","UNRELATED","INSUFFICIENT_INFO"
] * 2
vec = FeatureUnion([("word", TfidfVectorizer()), ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(3,4)))])
X = vec.fit_transform(texts)
clf = LogisticRegression(max_iter=200, random_state=42).fit(X, labels)
joblib.dump({"vectorizer": vec, "model": clf, "category_model": None, "category_classes": [], "version": "TEST_FIXTURE_ONLY"}, r"${fixtureModel.replace(/\\/g, "\\\\")}")
`;
    execFileSync(pythonBin, ["-c", buildPy], { stdio: "pipe" });

    const manager = new NewsClassifierWorkerManager({
      pythonBin,
      modelPathOverride: fixtureModel,
      maxInFlight: 2,
      maxQueueSize: 4,
      maxRequestBytes: 4096,
      requestTimeoutMs: 5000,
    });

    await manager.ensureStarted();
    assert.equal(manager.getTelemetry().state, "READY");

    // Concurrent predictions with unique request IDs
    const [r1, r2, r3] = await Promise.all([
      manager.predict({
        title: "Woman harassed near Salt Lake bus stop",
        summary: "FIR lodged",
        content: "",
      }),
      manager.predict({
        title: "Cricket match at Eden Gardens Sunday",
        summary: "Full house expected",
        content: "",
      }),
      manager.predict({
        title: "State launches 24/7 women helpline 1090",
        summary: "New cabinet grant",
        content: "",
      }),
    ]);

    assert.notEqual(r1.requestId, r2.requestId);
    assert.ok(r1.prediction.primaryLabel);
    assert.ok(r2.prediction.primaryLabel);
    assert.ok(r3.prediction.primaryLabel);
    assert.equal(manager.getTelemetry().mlSuccesses, 3);

    // Oversized request rejection
    await assert.rejects(async () => {
      await manager.predict({ title: "x".repeat(5000), summary: "", content: "" });
    }, /REQUEST_TOO_LARGE/);

    await manager.shutdown();
    assert.equal(manager.getTelemetry().state, "STOPPED");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
