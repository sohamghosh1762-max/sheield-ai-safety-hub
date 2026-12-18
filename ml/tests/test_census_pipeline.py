import json
import tempfile
import unittest
from pathlib import Path

import joblib
import numpy as np

from ml.census.audit_and_prepare import (
    DEMOGRAPHIC_FEATURE_COLUMNS,
    audit_and_prepare_census,
    parse_float_or_none,
    safe_pct,
)
from ml.census.clustering_pipeline import (
    check_supervised_forecasting_gate,
    run_census_clustering_pipeline,
    split_by_district_group,
)

CENSUS_CSV = Path("ml/datasets/cencus_2024_west_bengal.csv")


class TestCensusPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        tmp_dir = Path(cls.tmp.name)
        cls.audit_path = tmp_dir / "audit.json"
        cls.cleaned_path = tmp_dir / "cleaned.json"
        cls.model_path = tmp_dir / "bundle.joblib"
        cls.comp_path = tmp_dir / "comp.json"
        cls.prof_path = tmp_dir / "prof.json"
        cls.leak_path = tmp_dir / "leak.json"
        cls.svg1 = tmp_dir / "eval.svg"
        cls.svg2 = tmp_dir / "sizes.svg"

        cls.cleaned, cls.audit = audit_and_prepare_census(CENSUS_CSV, cls.audit_path, cls.cleaned_path)
        cls.report = run_census_clustering_pipeline(
            cls.cleaned_path,
            cls.model_path,
            cls.comp_path,
            cls.prof_path,
            cls.leak_path,
            cls.svg1,
            cls.svg2,
            seed=42,
        )

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def test_01_dataset_audit_counts_and_consistency(self) -> None:
        self.assertEqual(self.audit["total_records"], 1140)
        self.assertEqual(self.audit["column_count"], 106)
        self.assertEqual(self.audit["admin_level_counts"], {"STATE": 3, "DISTRICT": 57, "SUB_DISTRICT": 1080})
        self.assertEqual(self.audit["residence_type_counts"], {"TOTAL": 380, "RURAL": 380, "URBAN": 380})
        self.assertEqual(self.audit["duplicate_record_ids"], [])
        self.assertEqual(self.audit["negative_population_rows"], [])
        self.assertEqual(self.audit["gender_sum_mismatches"], [])
        self.assertEqual(self.audit["worker_sum_mismatches"], [])
        self.assertEqual(self.audit["total_rural_urban_mismatches"], [])

    def test_02_cleaned_subdistrict_isolation_and_denominator_checks(self) -> None:
        self.assertEqual(len(self.cleaned), 360)
        self.assertEqual(len({r["district_census_code"] for r in self.cleaned}), 19)
        self.assertTrue(all(r["admin_level"] == "SUB_DISTRICT" and r["residence_type"] == "TOTAL" for r in self.cleaned))
        self.assertIsNone(safe_pct(100.0, 0.0))
        self.assertIsNone(safe_pct(None, 500.0))
        self.assertIsNone(parse_float_or_none(""))

    def test_03_district_grouped_split_and_zero_overlap(self) -> None:
        tr, te = split_by_district_group(self.cleaned, test_ratio=0.2, seed=42)
        tr_d = {r["district_census_code"] for r in tr}
        te_d = {r["district_census_code"] for r in te}
        self.assertEqual(tr_d & te_d, set())
        self.assertEqual(len(tr) + len(te), 360)

        with self.assertRaises(ValueError):
            split_by_district_group([{"record_id": "bad", "district_census_code": ""}])

    def test_04_training_only_scaling_and_reproducible_clustering(self) -> None:
        leak = json.loads(self.leak_path.read_text(encoding="utf-8"))
        self.assertTrue(leak["checks"]["admin_identifier_leakage_removed"])
        self.assertTrue(leak["checks"]["duplicate_residence_leakage_removed"])
        self.assertTrue(leak["checks"]["aggregation_level_isolation"])
        self.assertTrue(leak["checks"]["imputation_and_scaling_fit_on_train_only"])
        self.assertEqual(leak["checks"]["parent_district_overlap_count"], 0)
        self.assertEqual(self.report["selected_k"], 3)

    def test_05_supervised_gate_and_serialized_model_bundle(self) -> None:
        gate = check_supervised_forecasting_gate(self.cleaned)
        self.assertFalse(gate["supported"])
        self.assertEqual(gate["message"], "Supervised population forecasting is not supported by the current dataset.")

        bundle = joblib.load(self.model_path)
        self.assertEqual(bundle["selected_k"], 3)
        self.assertEqual(bundle["feature_columns"], DEMOGRAPHIC_FEATURE_COLUMNS)
        sample_X = np.array([[float(self.cleaned[0][c] or 0.0) for c in DEMOGRAPHIC_FEATURE_COLUMNS]])
        pred = bundle["model"].predict(bundle["preprocessor"].transform(sample_X))
        self.assertEqual(len(pred), 1)
        self.assertIn(int(pred[0]), {0, 1, 2})
        self.assertTrue(self.svg1.exists() and self.svg2.exists())


if __name__ == "__main__":
    unittest.main()
