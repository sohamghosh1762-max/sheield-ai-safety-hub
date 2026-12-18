"""
Phase 8: GeoJSON Boundary Readiness & Validation Module.

Prepares the LGD administrative reference layer for future verified GeoJSON
boundaries. Never fabricates district polygons from names or city-center points.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple


def _is_valid_polygon_coords(geom_type: str, coords: Any) -> Tuple[bool, Optional[str]]:
    if geom_type == "Polygon":
        if not isinstance(coords, list) or not coords:
            return False, "EMPTY_POLYGON_RINGS"
        outer = coords[0]
        if not isinstance(outer, list) or len(outer) < 4:
            return False, "POLYGON_RING_TOO_SHORT"
        if outer[0] != outer[-1]:
            return False, "POLYGON_RING_NOT_CLOSED"
        return True, None
    if geom_type == "MultiPolygon":
        if not isinstance(coords, list) or not coords:
            return False, "EMPTY_MULTIPOLYGON"
        for poly in coords:
            ok, err = _is_valid_polygon_coords("Polygon", poly)
            if not ok:
                return False, err
        return True, None
    return False, f"UNSUPPORTED_GEOMETRY_TYPE:{geom_type}"


def validate_geojson_boundaries(
    geojson: Dict[str, Any],
    lgd_records: List[Dict[str, Any]],
    expected_level: str = "DISTRICT",
    boundary_vintage: str = "UNKNOWN",
) -> Dict[str, Any]:
    """
    Validate a GeoJSON FeatureCollection against cleaned LGD administrative units.
    Checks LGD code correspondence, hierarchy, vintage, geometry validity, and
    unmatched boundary features.
    """
    features = geojson.get("features") or []
    lgd_by_code = {
        int(r["lgd_code"]): r
        for r in lgd_records
        if r.get("admin_level") == expected_level and r.get("lgd_code") is not None
    }

    matched_codes = set()
    invalid_geometries: List[Dict[str, Any]] = []
    unmatched_features: List[Dict[str, Any]] = []
    hierarchy_mismatches: List[Dict[str, Any]] = []

    for idx, feat in enumerate(features):
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        geom_type = geom.get("type", "")
        coords = geom.get("coordinates")

        ok, geom_err = _is_valid_polygon_coords(geom_type, coords)
        if not ok:
            invalid_geometries.append({"feature_index": idx, "error": geom_err})

        raw_code = props.get("lgd_code") or props.get("district_lgd_code") or props.get("subdistrict_lgd_code")
        try:
            code = int(raw_code) if raw_code is not None and str(raw_code).strip() != "" else None
        except (TypeError, ValueError):
            code = None

        if code is None or code not in lgd_by_code:
            unmatched_features.append(
                {
                    "feature_index": idx,
                    "lgd_code": raw_code,
                    "name": props.get("name") or props.get("district_name"),
                }
            )
            continue

        matched_codes.add(code)
        rec = lgd_by_code[code]
        parent_code = props.get("state_lgd_code") or props.get("district_lgd_code")
        if expected_level == "SUB_DISTRICT" and parent_code is not None:
            try:
                if int(parent_code) != rec.get("district_lgd_code"):
                    hierarchy_mismatches.append(
                        {
                            "feature_index": idx,
                            "lgd_code": code,
                            "expected_district_lgd_code": rec.get("district_lgd_code"),
                            "actual_district_lgd_code": parent_code,
                        }
                    )
            except (TypeError, ValueError):
                hierarchy_mismatches.append({"feature_index": idx, "lgd_code": code, "error": "INVALID_PARENT_CODE"})

    missing_lgd_units = [
        {"lgd_code": code, "name": rec["admin_unit_original_name"]}
        for code, rec in sorted(lgd_by_code.items())
        if code not in matched_codes
    ]

    return {
        "boundary_vintage": boundary_vintage,
        "expected_level": expected_level,
        "total_features": len(features),
        "matched_lgd_count": len(matched_codes),
        "unmatched_features": unmatched_features,
        "missing_lgd_units_count": len(missing_lgd_units),
        "invalid_geometries": invalid_geometries,
        "hierarchy_mismatches": hierarchy_mismatches,
        "ready_for_spatial_join": (
            len(features) > 0
            and len(invalid_geometries) == 0
            and len(unmatched_features) == 0
            and len(hierarchy_mismatches) == 0
        ),
    }
