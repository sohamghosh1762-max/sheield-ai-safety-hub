#!/usr/bin/env python3
"""CLI bridge invoked by Node.js backend for XGBoost status & route segment analysis."""

import argparse
import json
import sys
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.model_registry import get_model_status  # noqa: E402
from safety_intelligence.route_analyzer import analyze_route_with_incidents  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="SHEield AI XGBoost Route Prediction CLI.")
    parser.add_argument("--status", action="store_true", help="Print model availability status JSON")
    args = parser.parse_args()

    if args.status:
        print(json.dumps(get_model_status().to_dict()))
        return 0

    raw_input = sys.stdin.read().strip()
    if not raw_input:
        print(json.dumps({"error": "No JSON input provided on stdin."}))
        return 1

    payload = json.loads(raw_input)
    coords = [(float(pt[0]), float(pt[1])) for pt in payload.get("coords", [])]
    incidents = payload.get("incidents", [])
    corridor_meters = float(payload.get("corridor_meters", 500.0))
    weather_severity = float(payload.get("weather_severity", 0.0))
    traffic_congestion = float(payload.get("traffic_congestion", 0.0))
    support_facilities_count = int(payload.get("support_facilities_count", 0))

    result = analyze_route_with_incidents(
        coords=coords,
        incidents=incidents,
        corridor_meters=corridor_meters,
        weather_severity=weather_severity,
        traffic_congestion=traffic_congestion,
        support_facilities_count=support_facilities_count,
    )
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
