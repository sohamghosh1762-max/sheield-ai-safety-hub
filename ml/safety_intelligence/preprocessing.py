"""Preprocessing, category standardization, and temporal ordering without data leakage."""

from datetime import datetime
from typing import Any, Dict, List, Optional

CATEGORY_ALIASES = {
    "CRIME AGAINST WOMEN": "CRIMES_AGAINST_WOMEN",
    "CRIMES AGAINST WOMEN": "CRIMES_AGAINST_WOMEN",
    "SEXUAL ASSAULT": "SEXUAL_OFFENCES",
    "SEXUAL OFFENCE": "SEXUAL_OFFENCES",
    "SEXUAL OFFENCES": "SEXUAL_OFFENCES",
    "KIDNAPPING": "KIDNAPPING_AND_ABDUCTION",
    "ABDUCTION": "KIDNAPPING_AND_ABDUCTION",
    "ASSAULT": "ASSAULT",
    "CRUELTY": "CRUELTY_AND_DOWRY",
    "DOWRY": "CRUELTY_AND_DOWRY",
    "HARASSMENT": "HARASSMENT",
    "STALKING": "HARASSMENT",
    "POOR LIGHTING": "INFRASTRUCTURE",
    "INFRASTRUCTURE": "INFRASTRUCTURE",
}


def standardize_crime_category(raw_category: Any) -> str:
    text = str(raw_category or "").strip().upper().replace("_", " ")
    if text in CATEGORY_ALIASES:
        return CATEGORY_ALIASES[text]
    for alias, canonical in CATEGORY_ALIASES.items():
        if alias in text:
            return canonical
    return "OTHER_VIOLENT_CRIMES" if "VIOLENT" in text else "OTHER"


def parse_iso_date(value: Any) -> Optional[datetime]:
    if not value:
        return None
    text = str(value).strip()
    for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%SZ", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text[:19], fmt)
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None


def preprocess_records(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Standardize categories, impute safe defaults, and sort chronologically."""
    processed: List[Dict[str, Any]] = []
    for row in records:
        dt = parse_iso_date(row.get("incident_date"))
        if dt is None:
            continue
        item = dict(row)
        item["crime_category"] = standardize_crime_category(row.get("crime_category"))
        item["parsed_date"] = dt
        item["verification_status"] = str(row.get("verification_status") or "UNVERIFIED").upper()
        item["severity"] = str(row.get("severity") or "MODERATE").upper()
        processed.append(item)

    processed.sort(key=lambda r: r["parsed_date"])
    return processed
