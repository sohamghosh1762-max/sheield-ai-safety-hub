"""
Phase 7: Census Crosswalk & Denominator Governance Helper.

Connects Census district/sub-district population records to LGD units while
keeping 2011 observed population strictly distinct from 2024 projections.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from .matching import AdministrativeMatcher


def crosswalk_census_records(
    matcher: AdministrativeMatcher,
    census_records: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Match Census population records to LGD units, preserving Census reference year
    and population_type ('OBSERVED_2011' vs 'PROJECTED_2024').
    """
    results: List[Dict[str, Any]] = []
    for rec in census_records:
        ref_year = int(rec["census_year"])
        pop_type = str(rec.get("population_type") or ("OBSERVED_2011" if ref_year == 2011 else "PROJECTED"))
        match_res = matcher.match(
            source_name=rec["admin_name"],
            target_level=rec.get("admin_level", "DISTRICT"),
            source_lgd_code=rec.get("lgd_code"),
            parent_district_name=rec.get("parent_district_name"),
            evidence_source=f"CENSUS_{ref_year}",
        )
        results.append(
            {
                **match_res,
                "census_year": ref_year,
                "population_type": pop_type,
                "census_code": rec.get("census_code"),
                "population": rec.get("population"),
            }
        )
    return results


def compute_crime_rate_per_lakh(
    crime_count: int,
    crime_year: int,
    population: Optional[float],
    population_year: int,
    population_type: str,
) -> Dict[str, Any]:
    """
    Compute rate per lakh while explicitly surfacing historical denominator
    warnings whenever crime_year != population_year (e.g. 2024 crime / 2011 Census).
    """
    if population is None or population <= 0:
        return {
            "rate_per_lakh": None,
            "denominator_warning": "MISSING_OR_NON_POSITIVE_POPULATION",
            "is_historical_denominator": False,
        }

    rate = round((crime_count / population) * 100_000.0, 4)
    is_historical = crime_year != population_year
    warning = (
        f"HISTORICAL_DENOMINATOR: {crime_year} crime count divided by {population_year} ({population_type}) population."
        if is_historical
        else None
    )
    return {
        "rate_per_lakh": rate,
        "crime_year": crime_year,
        "population_year": population_year,
        "population_type": population_type,
        "is_historical_denominator": is_historical,
        "denominator_warning": warning,
    }
