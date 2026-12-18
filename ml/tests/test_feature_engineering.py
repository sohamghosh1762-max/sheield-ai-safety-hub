import sys
import unittest
from datetime import datetime
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.config import FEATURE_COLUMNS
from safety_intelligence.feature_engineering import build_segment_features


class TestFeatureEngineering(unittest.TestCase):
    def test_temporal_leakage_prevention_and_precision_filter(self):
        ref_time = datetime(2026, 2, 1, 21, 0, 0)
        incidents = [
            {
                "id": "SYN-PRIOR",
                "crime_category": "HARASSMENT",
                "incident_date": "2026-01-20",
                "latitude": 22.651,
                "longitude": 88.381,
                "location_precision": "LOCALITY",
            },
            {
                "id": "SYN-FUTURE-LEAK",
                "crime_category": "ASSAULT",
                "incident_date": "2026-02-15",  # after ref_time -> must be excluded
                "latitude": 22.651,
                "longitude": 88.381,
                "location_precision": "LOCALITY",
            },
            {
                "id": "SYN-DISTRICT-AGG",
                "crime_category": "ASSAULT",
                "incident_date": "2026-01-10",
                "latitude": 22.651,
                "longitude": 88.381,
                "location_precision": "DISTRICT",  # broad aggregate -> must not match street segment
            },
        ]
        feats, matched = build_segment_features(
            segment_start=(22.650, 88.380),
            segment_end=(22.655, 88.385),
            incidents=incidents,
            reference_time=ref_time,
            corridor_meters=500.0,
        )
        self.assertEqual(list(feats.keys()), FEATURE_COLUMNS)
        self.assertEqual(matched, ["SYN-PRIOR"])
        self.assertEqual(feats["historical_crime_count"], 1.0)
        self.assertEqual(feats["is_night"], 1.0)


if __name__ == "__main__":
    unittest.main()
