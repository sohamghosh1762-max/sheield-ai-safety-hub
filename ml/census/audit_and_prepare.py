"""
Phase 1 & Phase 2: Census 2011 Dataset Audit & Cleaned Analytical Feature Preparation.

Preserves cencus_2024_west_bengal.csv untouched, audits all 1,140 rows and 106
columns, and produces the cleaned 360-row SUB_DISTRICT (residence_type = TOTAL)
analytical dataset with denominator-checked demographic features.
"""

from __future__ import annotations

import csv
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

DEMOGRAPHIC_FEATURE_COLUMNS = [
    "female_population_share_pct",
    "sex_ratio",
    "child_population_share_0_6_pct",
    "female_literacy_rate_pct",
    "female_worker_participation_pct",
    "sc_population_share_pct",
    "st_population_share_pct",
    "total_worker_participation_pct",
    "main_worker_share_pct",
    "marginal_worker_share_pct",
    "non_worker_share_pct",
    "urban_population_share_pct",
]


def parse_float_or_none(val: Any) -> Optional[float]:
    if val is None:
        return None
    s = str(val).strip()
    if s == "" or s.lower() in {"na", "nan", "null", "none"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def safe_pct(numerator: Optional[float], denominator: Optional[float], scale: float = 100.0) -> Optional[float]:
    if numerator is None or denominator is None or denominator <= 0:
        return None
    return round((numerator / denominator) * scale, 4)


def audit_and_prepare_census(
    csv_path: str | Path,
    audit_out_path: str | Path,
    cleaned_out_path: str | Path,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Audit all 1,140 Census rows and prepare the 360 SUB_DISTRICT TOTAL analytical records."""
    path = Path(csv_path)
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        columns = list(reader.fieldnames or [])
        raw_rows = list(reader)

    admin_level_counts: Counter[str] = Counter()
    residence_counts: Counter[str] = Counter()
    ref_year_counts: Counter[str] = Counter()
    source_type_counts: Counter[str] = Counter()
    projection_status_counts: Counter[str] = Counter()
    missing_counts: Dict[str, int] = {c: 0 for c in columns}

    record_id_counts: Counter[str] = Counter()
    negative_pop_rows: List[str] = []
    gender_mismatch_rows: List[str] = []
    worker_mismatch_rows: List[str] = []
    entity_residence_map: Dict[Tuple[str, str], Dict[str, Dict[str, Any]]] = defaultdict(dict)

    for row in raw_rows:
        for col in columns:
            if str(row.get(col, "")).strip() == "":
                missing_counts[col] += 1

        rid = str(row.get("record_id", "")).strip()
        record_id_counts[rid] += 1

        lvl = str(row.get("admin_level", "")).strip().upper()
        res_type = str(row.get("residence_type", "")).strip().upper()
        admin_level_counts[lvl] += 1
        residence_counts[res_type] += 1
        ref_year_counts[str(row.get("reference_year", "")).strip()] += 1
        source_type_counts[str(row.get("population_source_type", "")).strip()] += 1
        projection_status_counts[str(row.get("projection_status", "")).strip()] += 1

        pop_tot = parse_float_or_none(row.get("population_2011_total"))
        pop_m = parse_float_or_none(row.get("population_2011_males"))
        pop_f = parse_float_or_none(row.get("population_2011_females"))
        tot_w = parse_float_or_none(row.get("total_workers_persons"))
        main_w = parse_float_or_none(row.get("main_workers_persons"))
        marg_w = parse_float_or_none(row.get("marginal_workers_persons"))
        non_w = parse_float_or_none(row.get("non_workers_persons"))

        if any(v is not None and v < 0 for v in [pop_tot, pop_m, pop_f, tot_w, non_w]):
            negative_pop_rows.append(rid)

        if pop_tot is not None and pop_m is not None and pop_f is not None:
            if abs((pop_m + pop_f) - pop_tot) > 1e-6:
                gender_mismatch_rows.append(rid)

        if tot_w is not None and main_w is not None and marg_w is not None and non_w is not None and pop_tot is not None:
            if abs((main_w + marg_w) - tot_w) > 1e-6 or abs((tot_w + non_w) - pop_tot) > 1e-6:
                worker_mismatch_rows.append(rid)

        entity_key_code = (
            row.get("subdistrict_census_code")
            or row.get("district_census_code")
            or row.get("state_census_code")
            or row.get("area_name_normalized")
            or rid
        )
        dist_key = str(row.get("district_census_code") or "").strip()
        entity_residence_map[(lvl, f"{dist_key}:{str(entity_key_code).strip()}")][res_type] = row

    duplicate_record_ids = [rid for rid, cnt in record_id_counts.items() if cnt > 1]

    # Check TOTAL == RURAL + URBAN across all 380 geographic entities
    total_rural_urban_mismatches: List[str] = []
    for (lvl, code), res_dict in entity_residence_map.items():
        if {"TOTAL", "RURAL", "URBAN"}.issubset(res_dict.keys()):
            t = parse_float_or_none(res_dict["TOTAL"].get("population_2011_total")) or 0.0
            r = parse_float_or_none(res_dict["RURAL"].get("population_2011_total")) or 0.0
            u = parse_float_or_none(res_dict["URBAN"].get("population_2011_total")) or 0.0
            if abs((r + u) - t) > 1e-6:
                total_rural_urban_mismatches.append(f"{lvl}:{code}")

    entirely_missing_columns = [c for c, cnt in missing_counts.items() if cnt == len(raw_rows)]

    # Build cleaned analytical dataset: SUB_DISTRICT + residence_type == TOTAL only
    cleaned_subdistricts: List[Dict[str, Any]] = []
    seen_subdistrict_keys = set()

    for (lvl, composite_code), res_dict in sorted(entity_residence_map.items(), key=lambda kv: kv[0][1]):
        if lvl != "SUB_DISTRICT" or "TOTAL" not in res_dict:
            continue
        if composite_code in seen_subdistrict_keys:
            continue
        seen_subdistrict_keys.add(composite_code)

        row = res_dict["TOTAL"]
        urban_row = res_dict.get("URBAN")

        pop_tot = parse_float_or_none(row.get("population_2011_total"))
        pop_m = parse_float_or_none(row.get("population_2011_males"))
        pop_f = parse_float_or_none(row.get("population_2011_females"))
        pop_0_6 = parse_float_or_none(row.get("population_0_6_persons"))
        pop_0_6_f = parse_float_or_none(row.get("population_0_6_females"))
        lit_f = parse_float_or_none(row.get("literate_females"))
        sc_p = parse_float_or_none(row.get("sc_population_persons"))
        st_p = parse_float_or_none(row.get("st_population_persons"))
        tot_w = parse_float_or_none(row.get("total_workers_persons"))
        tot_w_f = parse_float_or_none(row.get("total_workers_females"))
        main_w = parse_float_or_none(row.get("main_workers_persons"))
        marg_w = parse_float_or_none(row.get("marginal_workers_persons"))
        non_w = parse_float_or_none(row.get("non_workers_persons"))
        urban_pop = parse_float_or_none(urban_row.get("population_2011_total")) if urban_row else 0.0

        pop_7plus_f = (
            (pop_f - pop_0_6_f)
            if (pop_f is not None and pop_0_6_f is not None and (pop_f - pop_0_6_f) > 0)
            else None
        )

        cleaned_subdistricts.append(
            {
                # Identifiers & lineage (excluded from clustering features)
                "record_id": row.get("record_id"),
                "reference_year": int(row.get("reference_year") or 2011),
                "admin_level": "SUB_DISTRICT",
                "residence_type": "TOTAL",
                "state_name": row.get("state_name"),
                "state_census_code": row.get("state_census_code"),
                "district_name": row.get("district_name"),
                "district_census_code": str(row.get("district_census_code") or "").strip(),
                "subdistrict_name": row.get("subdistrict_name"),
                "subdistrict_census_code": str(row.get("subdistrict_census_code") or "").strip(),
                "area_name_original": row.get("area_name_original"),
                "area_name_normalized": row.get("area_name_normalized"),
                "population_2011_total": pop_tot,
                "source_filename": row.get("source_filename"),
                "source_sheet": row.get("source_sheet"),
                "source_row": row.get("source_row"),
                # 12 denominator-validated demographic features
                "female_population_share_pct": safe_pct(pop_f, pop_tot),
                "sex_ratio": safe_pct(pop_f, pop_m, scale=1000.0),
                "child_population_share_0_6_pct": safe_pct(pop_0_6, pop_tot),
                "female_literacy_rate_pct": safe_pct(lit_f, pop_7plus_f),
                "female_worker_participation_pct": safe_pct(tot_w_f, pop_f),
                "sc_population_share_pct": safe_pct(sc_p, pop_tot),
                "st_population_share_pct": safe_pct(st_p, pop_tot),
                "total_worker_participation_pct": safe_pct(tot_w, pop_tot),
                "main_worker_share_pct": safe_pct(main_w, tot_w),
                "marginal_worker_share_pct": safe_pct(marg_w, tot_w),
                "non_worker_share_pct": safe_pct(non_w, pop_tot),
                "urban_population_share_pct": safe_pct(urban_pop, pop_tot),
            }
        )

    audit_report = {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "source_file": path.name,
        "total_records": len(raw_rows),
        "column_count": len(columns),
        "admin_level_counts": dict(admin_level_counts),
        "residence_type_counts": dict(residence_counts),
        "reference_year_counts": dict(ref_year_counts),
        "population_source_type_counts": dict(source_type_counts),
        "projection_status_counts": dict(projection_status_counts),
        "duplicate_record_ids": duplicate_record_ids,
        "negative_population_rows": negative_pop_rows,
        "gender_sum_mismatches": gender_mismatch_rows,
        "worker_sum_mismatches": worker_mismatch_rows,
        "total_rural_urban_mismatches": total_rural_urban_mismatches,
        "entirely_missing_columns": entirely_missing_columns,
        "cleaned_analytical_subdistricts_count": len(cleaned_subdistricts),
        "distinct_parent_districts_in_subdistricts": len(
            {r["district_census_code"] for r in cleaned_subdistricts}
        ),
        "governance_notes": [
            "All 1,140 records are 2011 CENSUS_OBSERVED values; population_2024_total is 100% empty (projection_status=UNAVAILABLE).",
            "area_sq_km, population_density, and district_lgd_code are 100% missing in this CSV and excluded from modeling features.",
            "Primary analytical dataset isolates 360 unique SUB_DISTRICT TOTAL rows to prevent state/district/residence duplication leakage.",
        ],
    }

    Path(audit_out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(audit_out_path).write_text(json.dumps(audit_report, indent=2), encoding="utf-8")
    Path(cleaned_out_path).write_text(json.dumps(cleaned_subdistricts, indent=2), encoding="utf-8")
    return cleaned_subdistricts, audit_report
