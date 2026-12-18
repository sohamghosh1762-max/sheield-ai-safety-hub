"""CSV & JSON dataset loader preserving source provenance and precision metadata."""

import csv
import json
from pathlib import Path
from typing import Any, Dict, List, Optional


def load_dataset_records(
    file_path: str | Path,
    column_mapping: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    """Load CSV or JSON safety dataset records and apply optional schema mapping."""
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(
            f"Dataset file not found at '{path}'. Please supply a verified CSV or JSON safety dataset before training."
        )

    suffix = path.suffix.lower()
    raw_rows: List[Dict[str, Any]] = []

    if suffix == ".csv":
        with path.open("r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            raw_rows = [dict(row) for row in reader]
    elif suffix == ".json":
        with path.open("r", encoding="utf-8") as f:
            payload = json.load(f)
            if isinstance(payload, list):
                raw_rows = [dict(r) for r in payload if isinstance(r, dict)]
            elif isinstance(payload, dict) and isinstance(payload.get("records"), list):
                raw_rows = [dict(r) for r in payload["records"] if isinstance(r, dict)]
            else:
                raise ValueError("JSON dataset must be a list of objects or contain a 'records' list.")
    else:
        raise ValueError(f"Unsupported dataset format '{suffix}'. Supported formats: .csv, .json")

    if not column_mapping:
        return raw_rows

    mapped_rows: List[Dict[str, Any]] = []
    for row in raw_rows:
        mapped = dict(row)
        for source_col, target_col in column_mapping.items():
            if source_col in row and target_col not in mapped:
                mapped[target_col] = row[source_col]
        mapped_rows.append(mapped)
    return mapped_rows
