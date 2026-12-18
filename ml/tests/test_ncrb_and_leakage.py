import sys
import unittest
from datetime import datetime
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.config import FEATURE_COLUMNS
from safety_intelligence.leakage_checks import (
    DataLeakageError,
    assert_no_forbidden_post_incident_features,
    assert_no_split_leakage,
    assert_temporal_ordering,
)
from safety_intelligence.model_comparison import compare_route_models, evaluate_production_gate
from safety_intelligence.ncrb_ingestion import (
    audit_and_normalize_ncrb_csv,
    normalize_district_name,
)


class TestNcrbAndLeakage(unittest.TestCase):
    def test_district_normalization_and_real_ncrb_audit_if_present(self):
        self.assertEqual(normalize_district_name("24 Parganas North"), "North 24 Parganas")
        self.assertEqual(normalize_district_name("Coochbehar"), "Cooch Behar")

        ncrb_csv = ML_ROOT / "datasets" / "ncrb_2024.csv"
        if ncrb_csv.exists():
            accepted, report, rejected = audit_and_normalize_ncrb_csv(ncrb_csv)
            self.assertEqual(report["total_rows"], 25623)
            self.assertEqual(report["accepted_rows"], 25623)
            self.assertEqual(report["duplicate_rows"], 0)
            self.assertEqual(report["invalid_numeric_rows"], 0)
            self.assertEqual(len(rejected), 0)
            self.assertEqual(len(accepted), 25623)

    def test_leakage_detectors_reject_split_and_temporal_violations(self):
        with self.assertRaises(DataLeakageError):
            assert_no_split_leakage(["id1", "id2"], ["id2", "id3"], ["id4"])
        with self.assertRaises(DataLeakageError):
            assert_temporal_ordering(
                [datetime(2026, 2, 10)],
                [datetime(2026, 2, 1)],
                [datetime(2026, 3, 1)],
            )
        with self.assertRaises(DataLeakageError):
            assert_no_forbidden_post_incident_features(["historical_crime_count", "risk_label"])

    def test_four_model_comparison_and_production_gate_blocks_small_synthetic_data(self):
        # Synthetic fixture ONLY for verifying 4-model comparison & production gate rejection
        rows = []
        labels = []
        for i in range(45):
            tier = i % 3
            row = {c: 0.0 for c in FEATURE_COLUMNS}
            row["historical_crime_count"] = float(tier * 2 + (i % 2))
            row["incident_density_per_km"] = float(tier * 3)
            row["is_night"] = 1.0 if tier == 2 else 0.0
            rows.append(row)
            labels.append(["LOW", "MODERATE", "HIGH"][tier])

        comp = compare_route_models(rows, labels, human_approved=False)
        for model_name in ("LogisticRegression", "RandomForest", "GradientBoosting", "XGBoost"):
            self.assertIn(model_name, comp["models"])
            gate = comp["models"][model_name]["production_gate"]
            self.assertFalse(gate["production_approved"])

        strict_gate = evaluate_production_gate(45, {"f1_macro": 0.99}, True, human_approved=True)
        self.assertFalse(strict_gate["production_approved"])


if __name__ == "__main__":
    unittest.main()
