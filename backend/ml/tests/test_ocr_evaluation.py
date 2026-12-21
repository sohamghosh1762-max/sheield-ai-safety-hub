import csv
import json
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.ml.plate_detector.evaluate_ocr import (
    analyze_character_confusions,
    compute_wer,
    evaluate_ocr_from_files,
)
from backend.ml.plate_detector.pipeline import normalize_indian_plate
from backend.ml.plate_detector.review_ocr_ground_truth import (
    GROUND_TRUTH_FIELDNAMES,
    normalize_ground_truth_plate,
)


class TestOcrEvaluationWorkflow(unittest.TestCase):
    def test_ground_truth_normalization_preserves_characters(self):
        self.assertEqual(normalize_ground_truth_plate(" wb-06 ab.1234 "), "WB06AB1234")
        # Must NOT heuristically rewrite O->0 on human-verified text
        self.assertEqual(normalize_ground_truth_plate("WB06OB1234"), "WB06OB1234")

    def test_evaluation_pending_when_unreviewed(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            gt_csv = tmp / "gt.csv"
            bench_csv = tmp / "bench.csv"
            out_json = tmp / "report.json"

            with open(gt_csv, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=GROUND_TRUTH_FIELDNAMES)
                w.writeheader()
                w.writerow({
                    "sample_index": "1",
                    "image_filename": "img1.jpg",
                    "image_path": "img1.jpg",
                    "ground_truth_registration_raw": "",
                    "ground_truth_registration_normalized": "",
                    "ground_truth_is_readable": "PENDING",
                    "exclusion_reason": "",
                    "review_status": "PENDING",
                    "reviewer_id": "",
                    "reviewer_confirmed": "FALSE",
                    "reviewed_at_utc": "",
                    "manual_reviewer_notes": "",
                })

            with open(bench_csv, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=["image_filename", "predicted_registration", "raw_ocr_text", "is_valid_format"])
                w.writeheader()
                w.writerow({"image_filename": "img1.jpg", "predicted_registration": "WB06AB1234", "raw_ocr_text": "WB 06 AB 1234", "is_valid_format": "TRUE"})

            report = evaluate_ocr_from_files(gt_csv, bench_csv, out_json)
            self.assertEqual(report["status"], "EVALUATION_PENDING")
            self.assertIsNone(report["metrics"]["exact_match_accuracy_percent"])
            self.assertIsNone(report["metrics"]["character_error_rate_mean"])

    def test_evaluated_metrics_and_confusion_analysis(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            gt_csv = tmp / "gt.csv"
            bench_csv = tmp / "bench.csv"
            out_json = tmp / "report.json"

            with open(gt_csv, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=GROUND_TRUTH_FIELDNAMES)
                w.writeheader()
                w.writerow({
                    "sample_index": "1",
                    "image_filename": "img1.jpg",
                    "image_path": "img1.jpg",
                    "ground_truth_registration_raw": "GJ03 CA 8871",
                    "ground_truth_registration_normalized": "GJ03CA8871",
                    "ground_truth_is_readable": "READABLE",
                    "exclusion_reason": "",
                    "review_status": "VERIFIED",
                    "reviewer_id": "tester",
                    "reviewer_confirmed": "TRUE",
                    "reviewed_at_utc": "2026-12-20T00:00:00Z",
                    "manual_reviewer_notes": "",
                })
                w.writerow({
                    "sample_index": "2",
                    "image_filename": "img2.jpg",
                    "image_path": "img2.jpg",
                    "ground_truth_registration_raw": "WB06AB1234",
                    "ground_truth_registration_normalized": "WB06AB1234",
                    "ground_truth_is_readable": "READABLE",
                    "exclusion_reason": "",
                    "review_status": "VERIFIED",
                    "reviewer_id": "tester",
                    "reviewer_confirmed": "TRUE",
                    "reviewed_at_utc": "2026-12-20T00:00:00Z",
                    "manual_reviewer_notes": "",
                })

            with open(bench_csv, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=["image_filename", "predicted_registration", "raw_ocr_text", "is_valid_format"])
                w.writeheader()
                w.writerow({"image_filename": "img1.jpg", "predicted_registration": "GJ03CA8871", "raw_ocr_text": "GJ03 CA 8871", "is_valid_format": "TRUE"})
                w.writerow({"image_filename": "img2.jpg", "predicted_registration": "W8O6AB1234", "raw_ocr_text": "W8O6AB1234", "is_valid_format": "FALSE"})

            report = evaluate_ocr_from_files(gt_csv, bench_csv, out_json)
            self.assertEqual(report["status"], "EVALUATED")
            self.assertEqual(report["metrics"]["exact_match_accuracy_percent"], 50.0)
            self.assertEqual(report["metrics"]["invalid_registration_format_rate_percent"], 50.0)
            conf = report["confusion_analysis"]["tracked_high_risk_confusions"]
            self.assertEqual(conf["B->8"], 1)
            self.assertEqual(conf["0->O"], 1)
            self.assertAlmostEqual(compute_wer("GJ03 CA 8871", "GJ03 CA 8871"), 0.0)

    def test_normalize_indian_plate_ind_india_prefix_suffix_and_edge_cases(self):
        # Prefix and suffix IND/INDIA removal
        for raw, expected, expected_fmt in [
            ("WB06AB1234IND", "WB06AB1234", "STANDARD_RTO"),
            ("INDWB06AB1234", "WB06AB1234", "STANDARD_RTO"),
            ("INDIA WB06AB1234", "WB06AB1234", "STANDARD_RTO"),
            ("WB06AB1234 INDIA", "WB06AB1234", "STANDARD_RTO"),
            ("wb-06.ab 1234 ind", "WB06AB1234", "STANDARD_RTO"),
            ("india-wb 06 ab.1234", "WB06AB1234", "STANDARD_RTO"),
            ("WB 06 AB 1234", "WB06AB1234", "STANDARD_RTO"),
            ("WB06AB1234", "WB06AB1234", "STANDARD_RTO"),
            ("22BH1234AAIND", "22BH1234AA", "BH_SERIES"),
            ("IND 22-BH-1234-AA", "22BH1234AA", "BH_SERIES"),
        ]:
            norm, is_valid, fmt = normalize_indian_plate(raw)
            self.assertEqual(norm, expected, f"Failed for {raw}")
            self.assertTrue(is_valid, f"Expected valid for {raw}")
            self.assertEqual(fmt, expected_fmt)

        # Preserve arbitrary trailing letters (do not blindly strip) and middle IND
        norm_xyz, valid_xyz, _ = normalize_indian_plate("WB06AB1234XYZ")
        self.assertEqual(norm_xyz, "WB06AB1234XYZ")
        self.assertFalse(valid_xyz)

        norm_mid, valid_mid, fmt_mid = normalize_indian_plate("WB06IND1234")
        self.assertEqual(norm_mid, "WB06IND1234")
        self.assertTrue(valid_mid)
        self.assertEqual(fmt_mid, "STANDARD_RTO")

        # Invalid / ambiguous short strings
        for bad in ("", "IND", "INDIA", "123456", "WB06"):
            _, is_valid, _ = normalize_indian_plate(bad)
            self.assertFalse(is_valid, f"Expected invalid for {bad}")


if __name__ == "__main__":
    unittest.main()
