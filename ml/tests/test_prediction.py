import sys
import tempfile
import unittest
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.config import FEATURE_COLUMNS
from safety_intelligence.model_trainer import train_xgboost_route_model
from safety_intelligence.predictor import predict_route_risk


class TestPrediction(unittest.TestCase):
    def test_untrained_model_returns_honest_awaiting_dataset_state(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            res = predict_route_risk(
                [{col: 0.0 for col in FEATURE_COLUMNS}],
                registry_path=Path(tmpdir) / "missing_registry.json",
                models_dir=Path(tmpdir),
            )
        self.assertFalse(res.model_available)
        self.assertIsNone(res.model_risk_score)
        self.assertEqual(res.status, "AWAITING_DATASET")

    def test_xgboost_train_evaluate_and_predict_with_synthetic_fixture(self):
        # Clearly labelled synthetic fixture ONLY for verifying XGBoost training/inference mechanics
        feature_rows = []
        labels = []
        for i in range(45):
            tier = i % 3
            count = float(tier * 3)
            row = {col: 0.0 for col in FEATURE_COLUMNS}
            row["historical_crime_count"] = count
            row["women_related_crime_count"] = float(tier)
            row["violent_crime_count"] = float(tier)
            row["incident_density_per_km"] = count * 2.0
            row["is_night"] = 1.0 if tier == 2 else 0.0
            feature_rows.append(row)
            labels.append(["LOW", "MODERATE", "HIGH"][tier])

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            reg_path = tmp / "registry.json"
            trained = train_xgboost_route_model(
                feature_rows=feature_rows,
                labels=labels,
                dataset_source="SYNTHETIC_UNIT_TEST_FIXTURE",
                version="xgb-test-v1",
                models_dir=tmp,
                registry_path=reg_path,
                promote_to_production=True,
                min_samples=30,
            )
            self.assertEqual(trained["model_version"], "xgb-test-v1")
            self.assertIn("accuracy", trained["metrics"])
            self.assertIn("confusion_matrix", trained["metrics"])

            pred = predict_route_risk(
                [feature_rows[2]],
                data_coverage="VERIFIED_INCIDENTS_AVAILABLE",
                registry_path=reg_path,
                models_dir=tmp,
            )
            self.assertTrue(pred.model_available)
            self.assertIn(pred.risk_category, ("LOW", "MODERATE", "HIGH"))
            self.assertIsNotNone(pred.model_risk_score)
            self.assertEqual(pred.model_version, "xgb-test-v1")


if __name__ == "__main__":
    unittest.main()
