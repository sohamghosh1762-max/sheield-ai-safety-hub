import sys
import tempfile
import unittest
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.route_analyzer import analyze_route_with_incidents, segment_route_polyline


class TestRouteAnalysis(unittest.TestCase):
    def test_route_segmentation_and_corridor_matching(self):
        # Synthetic Belgharia -> Barasat corridor test coordinates
        coords = [(22.657, 88.380), (22.680, 88.410), (22.705, 88.445), (22.722, 88.481)]
        segments = segment_route_polyline(coords, target_segment_meters=500.0)
        self.assertGreaterEqual(len(segments), 3)

        incidents = [
            {
                "id": "SYN-NEAR",
                "crime_category": "HARASSMENT",
                "incident_date": "2026-01-15",
                "latitude": 22.6805,
                "longitude": 88.4105,
                "location_precision": "LOCALITY",
            },
            {
                "id": "SYN-FAR",
                "crime_category": "ASSAULT",
                "incident_date": "2026-01-15",
                "latitude": 22.5000,
                "longitude": 88.2000,
                "location_precision": "LOCALITY",
            },
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            res = analyze_route_with_incidents(
                coords=coords,
                incidents=incidents,
                corridor_meters=500.0,
                registry_path=Path(tmpdir) / "empty_registry.json",
            )
        self.assertEqual(res["matched_incident_ids"], ["SYN-NEAR"])
        self.assertFalse(res["prediction"]["model_available"])
        self.assertEqual(res["prediction"]["status"], "AWAITING_DATASET")


if __name__ == "__main__":
    unittest.main()
