"""Dataset schema validation, duplicate detection, and coordinate precision checks."""

from typing import Any, Dict, Iterable, List, Optional, Tuple

from .config import OFFICIAL_CRIME_CATEGORIES
from .preprocessing import standardize_crime_category
from .schemas import DatasetValidationReport

REQUIRED_TRAINING_FIELDS = ("crime_category", "incident_date")
GEO_FIELDS = ("latitude", "longitude")


def _parse_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        num = float(val)
        return num
    except (TypeError, ValueError):
        return None


def validate_dataset_records(
    records: Iterable[Dict[str, Any]],
    require_coordinates: bool = False,
) -> Tuple[List[Dict[str, Any]], DatasetValidationReport]:
    """Validate records, track missing values, reject invalid coordinates, and detect duplicates."""
    rows = list(records)
    total_rows = len(rows)
    if total_rows == 0:
        return [], DatasetValidationReport(
            valid=False,
            total_rows=0,
            valid_rows=0,
            duplicate_rows=0,
            rejected_rows=0,
            missing_values={},
            errors=["Dataset is empty. Supply verified historical or incident records."],
        )

    missing_values: Dict[str, int] = {}
    seen_keys = set()
    valid_records: List[Dict[str, Any]] = []
    duplicate_rows = 0
    rejected_rows = 0
    errors: List[str] = []
    warnings: List[str] = []

    check_cols = ("crime_category", "incident_date", "latitude", "longitude", "source", "verification_status")
    for col in check_cols:
        missing_values[col] = 0

    for idx, row in enumerate(rows):
        for col in check_cols:
            if row.get(col) in (None, ""):
                missing_values[col] += 1

        category = str(row.get("crime_category") or row.get("category") or "").strip().upper()
        incident_date = str(row.get("incident_date") or row.get("date") or "").strip()

        if not category or not incident_date:
            rejected_rows += 1
            if len(errors) < 10:
                errors.append(f"Row {idx + 1}: missing required crime_category or incident_date.")
            continue

        lat = _parse_float(row.get("latitude"))
        lng = _parse_float(row.get("longitude"))
        precision = str(row.get("location_precision") or "UNKNOWN").strip().upper()

        if lat is not None or lng is not None:
            if lat is None or lng is None or not (-90.0 <= lat <= 90.0) or not (-180.0 <= lng <= 180.0):
                rejected_rows += 1
                if len(errors) < 10:
                    errors.append(f"Row {idx + 1}: invalid latitude/longitude coordinates.")
                continue
        elif require_coordinates:
            rejected_rows += 1
            continue

        # Never invent street-level coordinates for district-level aggregates
        if precision == "DISTRICT" and (lat is not None or lng is not None):
            warnings.append(f"Row {idx + 1}: district-level aggregate should not be used as street-level pin.")

        if category not in OFFICIAL_CRIME_CATEGORIES:
            category = standardize_crime_category(category)

        dedup_key = (
            str(row.get("original_record_id") or "").strip()
            or f"{category}|{incident_date}|{row.get('district', '')}|{lat}|{lng}"
        )
        if dedup_key in seen_keys:
            duplicate_rows += 1
            continue
        seen_keys.add(dedup_key)

        cleaned = dict(row)
        cleaned["crime_category"] = category
        cleaned["incident_date"] = incident_date
        cleaned["latitude"] = lat
        cleaned["longitude"] = lng
        cleaned["location_precision"] = precision
        valid_records.append(cleaned)

    report = DatasetValidationReport(
        valid=len(valid_records) > 0,
        total_rows=total_rows,
        valid_rows=len(valid_records),
        duplicate_rows=duplicate_rows,
        rejected_rows=rejected_rows,
        missing_values=missing_values,
        errors=errors,
        warnings=warnings[:10],
    )
    return valid_records, report
