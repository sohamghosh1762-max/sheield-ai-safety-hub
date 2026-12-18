"""NCRB 2018-2024 CSV Audit, Normalization & Idempotent Ingestion Pipeline."""

from __future__ import annotations

import csv
import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REQUIRED_NCRB_COLUMNS = (
    "year",
    "state_name",
    "district_name_source",
    "district_name_normalized",
    "reporting_unit",
    "unit_type",
    "dataset_family",
    "crime_category",
    "crime_head_source",
    "crime_head_normalized",
    "measurement_type",
    "count_value",
    "source_file",
    "data_status",
)

# Canonical West Bengal / India district normalization map (preserves unmatched units for review)
DISTRICT_ALIAS_MAP = {
    "24 PARGANAS NORTH": "North 24 Parganas",
    "NORTH 24 PARGANAS": "North 24 Parganas",
    "24 PARGANAS SOUTH": "South 24 Parganas",
    "SOUTH 24 PARGANAS": "South 24 Parganas",
    "COOCHBEHAR": "Cooch Behar",
    "COOCH BEHAR": "Cooch Behar",
    "DARJEELING": "Darjeeling",
    "PASCHIM BARDHAMAN": "Paschim Bardhaman",
    "PURBA BARDHAMAN": "Purba Bardhaman",
    "PASCHIM MEDINIPUR": "Paschim Medinipur",
    "PURBA MEDINIPUR": "Purba Medinipur",
}


def normalize_district_name(raw_name: str) -> str:
    cleaned = " ".join(str(raw_name or "").strip().split())
    if not cleaned:
        return ""
    upper = cleaned.upper()
    return DISTRICT_ALIAS_MAP.get(upper, cleaned)


def compute_ncrb_record_hash(row: Dict[str, Any]) -> str:
    canonical = "|".join(
        [
            str(row.get("year", "")),
            str(row.get("state_name", "")).strip(),
            str(row.get("district_name_normalized", "")).strip(),
            str(row.get("reporting_unit", "")).strip(),
            str(row.get("unit_type", "")).strip(),
            str(row.get("dataset_family", "")).strip(),
            str(row.get("crime_head_source", "")).strip(),
            str(row.get("measurement_type", "")).strip(),
            str(row.get("victim_gender", "")).strip(),
            str(row.get("victim_age_group", "")).strip(),
            str(row.get("source_row", "")).strip(),
        ]
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def audit_and_normalize_ncrb_csv(
    csv_path: str | Path,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any], List[Dict[str, Any]]]:
    """
    Audit and normalize an NCRB CSV file without altering original values.
    Returns (validated_or_review_records, audit_report, rejected_or_duplicate_records).
    """
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(f"NCRB dataset not found: {path}")

    with path.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        columns = list(reader.fieldnames or [])
        raw_rows = [dict(r) for r in reader]

    missing_cols = [c for c in REQUIRED_NCRB_COLUMNS if c not in columns]
    if missing_cols:
        raise ValueError(f"NCRB CSV missing required columns: {', '.join(missing_cols)}")

    missing_values: Dict[str, int] = {c: 0 for c in columns}
    seen_hashes = set()
    accepted_records: List[Dict[str, Any]] = []
    rejected_records: List[Dict[str, Any]] = []

    family_counts: Counter = Counter()
    status_counts: Counter = Counter()
    unit_type_counts: Counter = Counter()
    state_counts: Counter = Counter()
    year_counts: Counter = Counter()
    zero_count_rows = 0
    invalid_numeric_rows = 0
    duplicate_rows = 0
    unmatched_lgd_rows = 0

    for idx, raw in enumerate(raw_rows):
        for c in columns:
            if raw.get(c) is None or str(raw.get(c)).strip() == "":
                missing_values[c] += 1

        try:
            year = int(str(raw.get("year", "")).strip())
        except ValueError:
            invalid_numeric_rows += 1
            rejected_records.append({"row": idx + 1, "reason": "INVALID_YEAR", "raw": raw})
            continue

        try:
            count_val = int(float(str(raw.get("count_value", "")).strip()))
            if count_val < 0:
                raise ValueError("negative")
        except ValueError:
            invalid_numeric_rows += 1
            rejected_records.append({"row": idx + 1, "reason": "INVALID_COUNT_VALUE", "raw": raw})
            continue

        if count_val == 0:
            zero_count_rows += 1

        state_name = str(raw.get("state_name") or "").strip()
        dist_src = str(raw.get("district_name_source") or "").strip()
        dist_norm = normalize_district_name(str(raw.get("district_name_normalized") or dist_src))
        lgd_code = str(raw.get("district_lgd_code") or "").strip() or None
        if not lgd_code:
            unmatched_lgd_rows += 1

        data_status = str(raw.get("data_status") or "REQUIRES_REVIEW").strip().upper()
        if data_status not in ("VALIDATED", "REQUIRES_REVIEW", "INVALID"):
            data_status = "REQUIRES_REVIEW"

        rec_hash = compute_ncrb_record_hash(raw)
        if rec_hash in seen_hashes:
            duplicate_rows += 1
            rejected_records.append({"row": idx + 1, "reason": "DUPLICATE_RECORD", "hash": rec_hash})
            continue
        seen_hashes.add(rec_hash)

        source_row: Optional[int] = None
        try:
            sr = str(raw.get("source_row") or "").strip()
            source_row = int(sr) if sr else None
        except ValueError:
            source_row = None

        normalized = {
            "record_hash": rec_hash,
            "year": year,
            "state_name": state_name,
            "district_name_source": dist_src,
            "district_name_normalized": dist_norm,
            "district_lgd_code": lgd_code,
            "reporting_unit": str(raw.get("reporting_unit") or dist_norm).strip(),
            "unit_type": str(raw.get("unit_type") or "District").strip(),
            "dataset_family": str(raw.get("dataset_family") or "").strip(),
            "priority_level": str(raw.get("priority_level") or "").strip() or None,
            "crime_category": str(raw.get("crime_category") or "").strip(),
            "crime_head_source": str(raw.get("crime_head_source") or "").strip(),
            "crime_head_normalized": str(raw.get("crime_head_normalized") or "").strip(),
            "legal_framework": str(raw.get("legal_framework") or "").strip() or None,
            "legal_act": str(raw.get("legal_act") or "").strip() or None,
            "legal_section": str(raw.get("legal_section") or "").strip() or None,
            "legal_mapping_status": str(raw.get("legal_mapping_status") or "").strip() or None,
            "measurement_type": str(raw.get("measurement_type") or "CASES_REPORTED").strip(),
            "victim_gender": str(raw.get("victim_gender") or "").strip() or None,
            "victim_age_group": str(raw.get("victim_age_group") or "").strip() or None,
            "count_value": count_val,
            "count_unit": str(raw.get("count_unit") or "Cases").strip(),
            "source_file": str(raw.get("source_file") or path.name).strip(),
            "source_sheet": str(raw.get("source_sheet") or "").strip() or None,
            "source_row": source_row,
            "data_status": data_status,
        }
        accepted_records.append(normalized)

        family_counts[normalized["dataset_family"]] += 1
        status_counts[data_status] += 1
        unit_type_counts[normalized["unit_type"]] += 1
        state_counts[state_name] += 1
        year_counts[str(year)] += 1

    audit_report = {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "source_filename": path.name,
        "dataset_version": f"ncrb-{next(iter(year_counts), 'unknown')}-v1.0.0",
        "total_rows": len(raw_rows),
        "accepted_rows": len(accepted_records),
        "rejected_rows": len(rejected_records),
        "duplicate_rows": duplicate_rows,
        "invalid_numeric_rows": invalid_numeric_rows,
        "zero_count_rows": zero_count_rows,
        "unmatched_lgd_rows": unmatched_lgd_rows,
        "years": dict(year_counts),
        "states": dict(state_counts),
        "dataset_families": dict(family_counts),
        "data_status": dict(status_counts),
        "unit_types": dict(unit_type_counts),
        "missing_values": {k: v for k, v in missing_values.items() if v > 0},
        "notes": [
            "Zero reported values are preserved as reported 0 (never treated as missing or proof of zero crime).",
            "Missing district_lgd_code values are preserved as null (never fabricated).",
            "District-level statistics remain district-level aggregates and are never converted to street-level coordinates.",
        ],
    }
    return accepted_records, audit_report, rejected_records
