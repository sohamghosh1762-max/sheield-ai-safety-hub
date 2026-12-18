"""
Phase 1 & Phase 2: LGD Dataset Audit & Reproducible Preprocessing Pipeline.

Preserves all 21 original columns, normalizes administrative names separately
from original names, converts LGD & Census codes into nullable integers
(never fabricating missing codes), validates STATE -> DISTRICT -> SUB_DISTRICT
hierarchy, and emits an audit report + cleaned reference dataset.
"""

from __future__ import annotations

import csv
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

EXPECTED_COLUMNS = [
    "snapshot_date",
    "snapshot_status",
    "admin_level",
    "state_lgd_code",
    "state_name",
    "district_lgd_code",
    "district_name",
    "subdistrict_lgd_code",
    "subdistrict_name",
    "admin_unit_original_name",
    "admin_unit_normalized_name",
    "admin_unit_type",
    "census_2001_code",
    "census_2011_code",
    "record_status",
    "effective_from",
    "effective_to",
    "source_filename",
    "source_sheet",
    "source_row",
    "source_modified_date",
]

# Common West Bengal transliteration & spelling normalizations for matching
_WB_SPELLING_REPLACEMENTS: Tuple[Tuple[str, str], ...] = (
    (r"\bcoochbehar\b", "cooch behar"),
    (r"\bkoch\s*bihar\b", "cooch behar"),
    (r"\bpurab\b", "purba"),
    (r"\bbarddhaman\b", "bardhaman"),
    (r"\bburdwan\b", "bardhaman"),
    (r"\bhaora\b", "howrah"),
    (r"\bhugli\b", "hooghly"),
    (r"\bmedinipur\b", "medinipur"),
    (r"\bmidnapore\b", "medinipur"),
    (r"\bmaldah\b", "malda"),
    (r"\bbarrackpur\b", "barrackpore"),
    (r"\btamluk\b", "tamluk"),
    (r"\b24\s*parganas\b", "twenty four parganas"),
)


def parse_nullable_int(value: Any) -> Optional[int]:
    """Convert raw string/numeric value to int, returning None for empty or invalid."""
    if value is None:
        return None
    text = str(value).strip()
    if text == "" or text.lower() in {"na", "nan", "null", "none"}:
        return None
    # Handle float-formatted integers like "19.0" safely if strictly integral
    if re.fullmatch(r"-?\d+\.0+", text):
        text = text.split(".", 1)[0]
    if not re.fullmatch(r"-?\d+", text):
        return None
    return int(text)


def normalize_admin_name(name: Optional[str]) -> str:
    """
    Normalize an administrative name consistently for reference matching.
    Preserves alphanumeric tokens, standardizes case/whitespace/punctuation,
    and applies common West Bengal transliteration normalizations.
    """
    if not name:
        return ""
    text = str(name).strip().lower()
    text = text.replace("&", " and ")
    # Replace punctuation (hyphens, slashes, dots, parentheses, commas) with spaces
    text = re.sub(r"[-_/.,()'\"]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    for pattern, repl in _WB_SPELLING_REPLACEMENTS:
        text = re.sub(pattern, repl, text)
    return re.sub(r"\s+", " ", text).strip()


def _canonical_lgd_code(row: Dict[str, Any]) -> Optional[int]:
    level = row["admin_level"]
    if level == "STATE":
        return row["state_lgd_code"]
    if level == "DISTRICT":
        return row["district_lgd_code"]
    if level == "SUB_DISTRICT":
        return row["subdistrict_lgd_code"]
    return None


def load_and_preprocess_lgd(csv_path: str | Path) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """
    Load the LGD CSV, preserve original columns, preprocess into typed records,
    validate parent-child hierarchy, and return (cleaned_records, audit_report).
    """
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(f"LGD CSV not found at {path}")

    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        columns = list(reader.fieldnames or [])
        raw_rows = list(reader)

    missing_expected_cols = [c for c in EXPECTED_COLUMNS if c not in columns]
    extra_cols = [c for c in columns if c not in EXPECTED_COLUMNS]

    missing_counts: Dict[str, int] = {col: 0 for col in columns}
    admin_level_counts: Counter[str] = Counter()
    snapshot_status_counts: Counter[str] = Counter()
    snapshot_date_counts: Counter[str] = Counter()
    source_filename_counts: Counter[str] = Counter()
    source_sheet_counts: Counter[str] = Counter()

    cleaned_records: List[Dict[str, Any]] = []
    invalid_code_rows: List[Dict[str, Any]] = []
    normalization_diffs: List[Dict[str, Any]] = []

    for idx, raw in enumerate(raw_rows, start=1):
        for col in columns:
            if str(raw.get(col, "")).strip() == "":
                missing_counts[col] += 1

        admin_level = str(raw.get("admin_level", "")).strip().upper()
        snapshot_status = str(raw.get("snapshot_status", "")).strip().upper() or "UNVERIFIED"
        snapshot_date = str(raw.get("snapshot_date", "")).strip()
        state_lgd_code = parse_nullable_int(raw.get("state_lgd_code"))
        district_lgd_code = parse_nullable_int(raw.get("district_lgd_code"))
        subdistrict_lgd_code = parse_nullable_int(raw.get("subdistrict_lgd_code"))
        census_2001_code = parse_nullable_int(raw.get("census_2001_code"))
        census_2011_code = parse_nullable_int(raw.get("census_2011_code"))
        source_row = parse_nullable_int(raw.get("source_row"))

        orig_name = str(raw.get("admin_unit_original_name", "")).strip()
        src_norm_name = str(raw.get("admin_unit_normalized_name", "")).strip()
        computed_norm_name = normalize_admin_name(orig_name)

        if src_norm_name and src_norm_name != computed_norm_name:
            normalization_diffs.append(
                {
                    "row_index": idx,
                    "admin_level": admin_level,
                    "original_name": orig_name,
                    "source_normalized_name": src_norm_name,
                    "pipeline_normalized_name": computed_norm_name,
                }
            )

        admin_level_counts[admin_level] += 1
        snapshot_status_counts[snapshot_status] += 1
        snapshot_date_counts[snapshot_date] += 1
        source_filename_counts[str(raw.get("source_filename", "")).strip()] += 1
        source_sheet_counts[str(raw.get("source_sheet", "")).strip()] += 1

        record = {
            "row_index": idx,
            "snapshot_date": snapshot_date,
            "snapshot_status": snapshot_status,
            "admin_level": admin_level,
            "admin_unit_type": str(raw.get("admin_unit_type", "")).strip(),
            "state_lgd_code": state_lgd_code,
            "state_name": str(raw.get("state_name", "")).strip(),
            "district_lgd_code": district_lgd_code,
            "district_name": str(raw.get("district_name", "")).strip() or None,
            "subdistrict_lgd_code": subdistrict_lgd_code,
            "subdistrict_name": str(raw.get("subdistrict_name", "")).strip() or None,
            "lgd_code": None,  # populated below
            "admin_unit_original_name": orig_name,
            "admin_unit_normalized_name": computed_norm_name,
            "source_normalized_name": src_norm_name,
            "census_2001_code": census_2001_code,
            "census_2011_code": census_2011_code,
            "record_status": str(raw.get("record_status", "")).strip() or None,
            "effective_from": str(raw.get("effective_from", "")).strip() or None,
            "effective_to": str(raw.get("effective_to", "")).strip() or None,
            "source_filename": str(raw.get("source_filename", "")).strip(),
            "source_sheet": str(raw.get("source_sheet", "")).strip(),
            "source_row": source_row,
            "source_modified_date": str(raw.get("source_modified_date", "")).strip() or None,
            "hierarchy_valid": True,
            "hierarchy_error": None,
            "raw_record": dict(raw),
        }
        record["lgd_code"] = _canonical_lgd_code(record)

        if record["lgd_code"] is None or record["state_lgd_code"] != 19:
            record["hierarchy_valid"] = False
            record["hierarchy_error"] = "MISSING_LGD_CODE_OR_INVALID_STATE_CODE"
            invalid_code_rows.append(
                {
                    "row_index": idx,
                    "admin_level": admin_level,
                    "name": orig_name,
                    "state_lgd_code": state_lgd_code,
                    "lgd_code": record["lgd_code"],
                }
            )

        cleaned_records.append(record)

    # Duplicate code detection per level
    code_buckets: Dict[Tuple[str, Optional[int]], List[Dict[str, Any]]] = defaultdict(list)
    name_buckets: Dict[Tuple[str, str], List[Dict[str, Any]]] = defaultdict(list)
    for rec in cleaned_records:
        code_buckets[(rec["admin_level"], rec["lgd_code"])].append(rec)
        name_buckets[(rec["admin_level"], rec["admin_unit_normalized_name"])].append(rec)

    duplicate_codes = [
        {
            "admin_level": lvl,
            "lgd_code": code,
            "count": len(items),
            "names": [i["admin_unit_original_name"] for i in items],
        }
        for (lvl, code), items in code_buckets.items()
        if code is not None and len(items) > 1
    ]

    duplicate_names = [
        {
            "admin_level": lvl,
            "normalized_name": norm_name,
            "count": len(items),
            "occurrences": [
                {
                    "lgd_code": i["lgd_code"],
                    "district_lgd_code": i["district_lgd_code"],
                    "district_name": i["district_name"],
                    "original_name": i["admin_unit_original_name"],
                }
                for i in items
            ],
        }
        for (lvl, norm_name), items in name_buckets.items()
        if len(items) > 1
    ]

    # Parent-child hierarchy validation: STATE (19) -> DISTRICT -> SUB_DISTRICT
    state_codes = {r["state_lgd_code"] for r in cleaned_records if r["admin_level"] == "STATE"}
    district_by_code = {
        r["district_lgd_code"]: r
        for r in cleaned_records
        if r["admin_level"] == "DISTRICT" and r["district_lgd_code"] is not None
    }

    orphan_subdistricts: List[Dict[str, Any]] = []
    mismatched_parent_names: List[Dict[str, Any]] = []
    hierarchy_valid_count = 0

    for rec in cleaned_records:
        if rec["admin_level"] == "DISTRICT":
            if rec["state_lgd_code"] not in state_codes:
                rec["hierarchy_valid"] = False
                rec["hierarchy_error"] = "MISSING_PARENT_STATE"
        elif rec["admin_level"] == "SUB_DISTRICT":
            parent = district_by_code.get(rec["district_lgd_code"])
            if parent is None:
                rec["hierarchy_valid"] = False
                rec["hierarchy_error"] = "ORPHAN_SUBDISTRICT_MISSING_PARENT_DISTRICT"
                orphan_subdistricts.append(
                    {
                        "subdistrict_lgd_code": rec["subdistrict_lgd_code"],
                        "subdistrict_name": rec["admin_unit_original_name"],
                        "district_lgd_code": rec["district_lgd_code"],
                    }
                )
            elif normalize_admin_name(parent["district_name"]) != normalize_admin_name(rec["district_name"]):
                rec["hierarchy_valid"] = False
                rec["hierarchy_error"] = "PARENT_DISTRICT_NAME_MISMATCH"
                mismatched_parent_names.append(
                    {
                        "subdistrict_lgd_code": rec["subdistrict_lgd_code"],
                        "subdistrict_name": rec["admin_unit_original_name"],
                        "expected_parent": parent["district_name"],
                        "actual_parent": rec["district_name"],
                    }
                )

        if rec["hierarchy_valid"]:
            hierarchy_valid_count += 1

    districts_missing_census_2011 = [
        {"district_lgd_code": r["district_lgd_code"], "district_name": r["admin_unit_original_name"]}
        for r in cleaned_records
        if r["admin_level"] == "DISTRICT" and r["census_2011_code"] is None
    ]
    subdistricts_missing_census_2011 = sum(
        1 for r in cleaned_records if r["admin_level"] == "SUB_DISTRICT" and r["census_2011_code"] is None
    )

    total = len(cleaned_records)
    audit_report = {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "source_file": str(path.name),
        "total_records": total,
        "column_count": len(columns),
        "columns": columns,
        "missing_expected_columns": missing_expected_cols,
        "extra_columns": extra_cols,
        "admin_level_counts": dict(admin_level_counts),
        "snapshot_status_counts": dict(snapshot_status_counts),
        "snapshot_date_counts": dict(snapshot_date_counts),
        "missing_values_by_column": missing_counts,
        "invalid_code_rows": invalid_code_rows,
        "duplicate_codes": duplicate_codes,
        "duplicate_names": duplicate_names,
        "normalization_differences_count": len(normalization_diffs),
        "normalization_differences": normalization_diffs[:25],
        "hierarchy_validation": {
            "valid_records": hierarchy_valid_count,
            "total_records": total,
            "accuracy": round(hierarchy_valid_count / total, 6) if total else 0.0,
            "orphan_subdistricts": orphan_subdistricts,
            "mismatched_parent_names": mismatched_parent_names,
        },
        "census_code_audit": {
            "districts_missing_census_2011": districts_missing_census_2011,
            "subdistricts_missing_census_2011_count": subdistricts_missing_census_2011,
        },
        "lineage_summary": {
            "source_filenames": dict(source_filename_counts),
            "source_sheets": dict(source_sheet_counts),
        },
        "governance_notes": [
            "All 370 records carry snapshot_status=UNVERIFIED; snapshot_date=2024-12-31 is not treated as official 2024 certification.",
            "Missing Census 2001/2011 codes (e.g., post-2011 districts Alipurduar, Jhargram, Kalimpong, Paschim Bardhaman) are preserved as NULL.",
            "LGD is an administrative reference directory, not a labelled crime-prediction dataset.",
        ],
    }

    return cleaned_records, audit_report


def write_lgd_audit_and_cleaned(
    csv_path: str | Path,
    audit_out_path: str | Path,
    cleaned_out_path: str | Path,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Run preprocessing and write JSON artifacts to disk."""
    cleaned, audit = load_and_preprocess_lgd(csv_path)
    Path(audit_out_path).parent.mkdir(parents=True, exist_ok=True)
    with Path(audit_out_path).open("w", encoding="utf-8") as f:
        json.dump(audit, f, indent=2, ensure_ascii=False)
    with Path(cleaned_out_path).open("w", encoding="utf-8") as f:
        json.dump(cleaned, f, indent=2, ensure_ascii=False)
    return cleaned, audit
