#!/usr/bin/env python3
"""CLI script to validate a verified dataset and train the XGBoost route risk model."""

import argparse
import json
import sys
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.config import FEATURE_COLUMNS  # noqa: E402
from safety_intelligence.data_loader import load_dataset_records  # noqa: E402
from safety_intelligence.data_validator import validate_dataset_records  # noqa: E402
from safety_intelligence.model_trainer import train_xgboost_route_model  # noqa: E402
from safety_intelligence.preprocessing import preprocess_records  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Train SHEield AI XGBoost route risk model.")
    parser.add_argument("--dataset", type=str, default="", help="Path to CSV or JSON dataset")
    parser.add_argument("--source", type=str, default="Admin Uploaded Dataset", help="Dataset source name")
    parser.add_argument("--version", type=str, default=None, help="Optional model version tag")
    parser.add_argument("--promote", action="store_true", help="Promote validated model to production")
    args = parser.parse_args()

    if not args.dataset:
        print(
            json.dumps(
                {
                    "ok": False,
                    "status": "DATASET_REQUIRED",
                    "message": "No dataset supplied. Provide --dataset <path/to/verified.csv|json> to train XGBoost.",
                }
            )
        )
        return 1

    try:
        raw = load_dataset_records(args.dataset)
        valid_rows, report = validate_dataset_records(raw)
        if not report.valid:
            print(json.dumps({"ok": False, "status": "VALIDATION_FAILED", "report": report.to_dict()}))
            return 1

        processed = preprocess_records(valid_rows)
        feature_rows = []
        labels = []
        for row in processed:
            lbl = str(row.get("risk_label") or "").strip().upper()
            if lbl not in ("LOW", "MODERATE", "HIGH"):
                continue
            feature_rows.append({col: float(row.get(col, 0.0) or 0.0) for col in FEATURE_COLUMNS})
            labels.append(lbl)

        if not feature_rows:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "status": "LABELS_REQUIRED",
                        "message": "Dataset has no rows with valid 'risk_label' (LOW | MODERATE | HIGH).",
                    }
                )
            )
            return 1

        result = train_xgboost_route_model(
            feature_rows=feature_rows,
            labels=labels,
            dataset_source=args.source,
            version=args.version,
            promote_to_production=args.promote,
        )
        print(json.dumps({"ok": True, "status": "TRAINED", **result}))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "status": "ERROR", "message": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
