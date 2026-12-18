"""Leak-free geospatial & contextual feature engineering for route segments."""

import math
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from .config import FEATURE_COLUMNS
from .preprocessing import parse_iso_date

EARTH_RADIUS_M = 6371008.8


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def point_to_segment_distance_meters(
    px: float,
    py: float,
    ax: float,
    ay: float,
    bx: float,
    by: float,
) -> float:
    """Approximate minimum geodesic distance in meters from point (px,py) to segment AB."""
    mid_lat = math.radians((ax + bx) / 2.0)
    m_per_deg_lat = 111132.92
    m_per_deg_lng = 111412.84 * max(0.1, math.cos(mid_lat))

    apx = (px - ax) * m_per_deg_lat
    apy = (py - ay) * m_per_deg_lng
    abx = (bx - ax) * m_per_deg_lat
    aby = (by - ay) * m_per_deg_lng

    ab_len_sq = abx * abx + aby * aby
    if ab_len_sq <= 1e-9:
        return math.hypot(apx, apy)

    t = max(0.0, min(1.0, (apx * abx + apy * aby) / ab_len_sq))
    closest_x = abx * t
    closest_y = aby * t
    return math.hypot(apx - closest_x, apy - closest_y)


def build_segment_features(
    segment_start: Tuple[float, float],
    segment_end: Tuple[float, float],
    incidents: List[Dict[str, Any]],
    reference_time: datetime,
    corridor_meters: float = 500.0,
    weather_severity: float = 0.0,
    traffic_congestion: float = 0.0,
    support_facilities_count: int = 0,
) -> Tuple[Dict[str, float], List[str]]:
    """
    Build a leak-free 14-feature vector for a route segment.
    Strictly filters out incidents whose incident_date is after `reference_time`.
    """
    seg_len_m = max(10.0, haversine_meters(segment_start[0], segment_start[1], segment_end[0], segment_end[1]))
    seg_len_km = seg_len_m / 1000.0

    matched_ids: List[str] = []
    distances: List[float] = []
    women_count = 0
    violent_count = 0
    harassment_count = 0
    recent_90d_count = 0

    for inc in incidents:
        lat = inc.get("latitude")
        lng = inc.get("longitude")
        if lat is None or lng is None:
            continue
        precision = str(inc.get("location_precision") or "UNKNOWN").upper()
        if precision in ("DISTRICT", "STATE", "UNKNOWN"):
            continue

        inc_dt = inc.get("parsed_date") or parse_iso_date(inc.get("incident_date"))
        if inc_dt is not None and inc_dt > reference_time:
            # Prevent temporal data leakage
            continue

        dist_m = point_to_segment_distance_meters(
            float(lat), float(lng), segment_start[0], segment_start[1], segment_end[0], segment_end[1]
        )
        if dist_m <= corridor_meters:
            matched_ids.append(str(inc.get("id") or inc.get("original_record_id") or len(matched_ids)))
            distances.append(dist_m)
            cat = str(inc.get("crime_category") or "").upper()
            if cat in ("CRIMES_AGAINST_WOMEN", "SEXUAL_OFFENCES", "CRUELTY_AND_DOWRY", "HARASSMENT"):
                women_count += 1
            if cat in ("ASSAULT", "SEXUAL_OFFENCES", "KIDNAPPING_AND_ABDUCTION", "OTHER_VIOLENT_CRIMES"):
                violent_count += 1
            if cat == "HARASSMENT":
                harassment_count += 1
            if inc_dt is not None and (reference_time - inc_dt).days <= 90:
                recent_90d_count += 1

    total_count = len(matched_ids)
    hour = float(reference_time.hour)
    is_night = 1.0 if (reference_time.hour >= 20 or reference_time.hour < 6) else 0.0
    day_of_week = float(reference_time.weekday())

    features = {
        "historical_crime_count": float(total_count),
        "women_related_crime_count": float(women_count),
        "violent_crime_count": float(violent_count),
        "harassment_ratio": float(harassment_count / total_count) if total_count > 0 else 0.0,
        "incident_density_per_km": float(total_count / seg_len_km),
        "min_incident_distance_m": float(min(distances)) if distances else float(corridor_meters),
        "incident_frequency_90d": float(recent_90d_count),
        "hour_of_day": hour,
        "is_night": is_night,
        "day_of_week": day_of_week,
        "weather_severity": float(weather_severity),
        "traffic_congestion": float(traffic_congestion),
        "support_facilities_count": float(support_facilities_count),
        "data_coverage_score": 1.0 if total_count > 0 else 0.25,
    }
    ordered = {col: float(features[col]) for col in FEATURE_COLUMNS}
    return ordered, matched_ids
