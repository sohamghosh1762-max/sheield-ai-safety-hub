import sys
import unittest
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.data_validator import validate_dataset_records
from safety_intelligence.preprocessing import preprocess_records, standardize_crime_category


class TestPreprocessing(unittest.TestCase):
    def test_category_standardization_and_validation(self):
        # Synthetic test fixture for software validation only
        raw = [
            {
                "original_record_id": "SYN-1",
                "crime_category": "sexual assault",
                "incident_date": "2026-01-10",
                "latitude": 22.65,
                "longitude": 88.38,
                "location_precision": "LOCALITY",
            },
            {
                "original_record_id": "SYN-1",  # duplicate
                "crime_category": "sexual assault",
                "incident_date": "2026-01-10",
                "latitude": 22.65,
                "longitude": 88.38,
                "location_precision": "LOCALITY",
            },
            {
                "original_record_id": "SYN-BAD-GEO",
                "crime_category": "ASSAULT",
                "incident_date": "2026-01-05",
                "latitude": 199.0,
                "longitude": 88.38,
            },
        ]
        self.assertEqual(standardize_crime_category("sexual assault"), "SEXUAL_OFFENCES")
        valid, report = validate_dataset_records(raw)
        self.assertEqual(report.valid_rows, 1)
        self.assertEqual(report.duplicate_rows, 1)
        self.assertEqual(report.rejected_rows, 1)
        processed = preprocess_records(valid)
        self.assertEqual(len(processed), 1)
        self.assertEqual(processed[0]["crime_category"], "SEXUAL_OFFENCES")


if __name__ == "__main__":
    unittest.main()
