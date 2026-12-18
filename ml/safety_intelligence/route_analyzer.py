"""Route segmentation, incident matching, and transparent multi-route comparison."""

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config import DEFAULT_CORRIDOR_METERS, DEFAULT_SEGMENT_LENGTH_METERS, REGISTRY_PATH
from .feature_engineering import build_segment_features, haversine_meters
from .predictor import predict_route_risk
from .schemas import SegmentFeatureVector


def segment_route_polyline(
    coords: List[Tuple[float, float]],
    target_segment_meters: float = DEFAULT_SEGMENT_LENGTH_METERS,
) -> List[Tuple[Tuple[float, float], Tuple[float, float], float]]:
    """Split a route polyline [(lat, lng), ...] into manageable geographic segments."""
    if len(coords) < 2:
        return []

    segments: List[Tuple[Tuple[float, float], Tuple[float, float], float]] = []
    acc_dist = 0.0
    seg_start = coords[0]

    for i in range(1, len(coords)):
        prev_pt = coords[i - 1]
        curr_pt = coords[i]
        step_m = haversine_meters(prev_pt[0], prev_pt[1], curr_pt[0], curr_pt[1])
        acc_dist += step_m
        if acc_dist >= target_segment_meters or i == len(coords) - 1:
            segments.append((seg_start, curr_pt, acc_dist / 1000.0))
            seg_start = curr_pt
            acc_dist = 0.0

    return segments


def analyze_route_with_incidents(
    coords: List[Tuple[float, float]],
    incidents: List[Dict[str, Any]],
    corridor_meters: float = DEFAULT_CORRIDOR_METERS,
    reference_time: Optional[datetime] = None,
    weather_severity: float = 0.0,
    traffic_congestion: float = 0.0,
    support_facilities_count: int = 0,
    registry_path: Path = REGISTRY_PATH,
) -> Dict[str, Any]:
    """Segment a route, match eligible incidents, build features, and run XGBoost if available."""
    ref_dt = reference_time or datetime.now(timezone.utc).replace(tzinfo=None)
    segments = segment_route_polyline(coords)
    segment_vectors: List[SegmentFeatureVector] = []
    matched_unique_ids = set()

    for idx, (start_pt, end_pt, len_km) in enumerate(segments):
        feats, matched_ids = build_segment_features(
            segment_start=start_pt,
            segment_end=end_pt,
            incidents=incidents,
            reference_time=ref_dt,
            corridor_meters=corridor_meters,
            weather_severity=weather_severity,
            traffic_congestion=traffic_congestion,
            support_facilities_count=support_facilities_count,
        )
        matched_unique_ids.update(matched_ids)
        segment_vectors.append(
            SegmentFeatureVector(
                segment_index=idx,
                length_km=round(len_km, 3),
                features=feats,
                matched_incident_ids=matched_ids,
            )
        )

    data_coverage = "VERIFIED_INCIDENTS_AVAILABLE" if len(incidents) > 0 else "INSUFFICIENT_INCIDENT_DATA"
    prediction = predict_route_risk(
        [sv.features for sv in segment_vectors],
        data_coverage=data_coverage,
        registry_path=registry_path,
    )

    return {
        "segment_count": len(segment_vectors),
        "matched_incident_count": len(matched_unique_ids),
        "matched_incident_ids": sorted(matched_unique_ids),
        "prediction": prediction.to_dict(),
        "segments": [sv.to_dict() for sv in segment_vectors],
    }
