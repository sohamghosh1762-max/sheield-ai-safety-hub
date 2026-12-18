#!/usr/bin/env python3
"""CLI to audit and normalize NCRB CSV into JSON artifacts for PostgreSQL ingestion."""

import argparse
import json
import sys
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.ncrb_ingestion import audit_and_normalize_ncrb_csv  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit and normalize NCRB CSV dataset.")
    parser.add_argument("--csv", required=True, help="Path to NCRB CSV file")
    parser.add_argument("--out-dir", default=str(ML_ROOT / "datasets"), help="Output directory")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    accepted, report, rejected = audit_and_normalize_ncrb_csv(args.csv)
    report_path = out_dir / "ncrb_2024_audit_report.json"
    cleaned_path = out_dir / "ncrb_2024_cleaned.json"

    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    cleaned_path.write_text(
        json.dumps({"audit": report, "records": accepted, "rejected": rejected}),
        encoding="utf-8",
    )
    print(json.dumps({"ok": True, "reportPath": str(report_path), "cleanedPath": str(cleaned_path), "audit": report}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
