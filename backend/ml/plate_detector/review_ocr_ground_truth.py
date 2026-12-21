"""
SHEield AI - Manual Ground-Truth Review Workflow for PaddleOCR Validation
Maintains strict separation between OCR predictions and human-verified ground truth.
Never auto-accepts OCR output as ground truth and never fabricates missing labels.
"""

from __future__ import annotations

import argparse
import csv
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional


DEFAULT_BENCHMARK_CSV = Path("backend/ml/plate_detector/experiments/ocr_validation_sample_benchmark.csv")
DEFAULT_GROUND_TRUTH_CSV = Path("backend/ml/plate_detector/ocr_validation_ground_truth.csv")
DEFAULT_VAL_DIR = Path("datasets/number_plates_grouped/images/valid")

GROUND_TRUTH_FIELDNAMES = [
    "sample_index",
    "image_filename",
    "image_path",
    "ground_truth_registration_raw",
    "ground_truth_registration_normalized",
    "ground_truth_is_readable",
    "exclusion_reason",
    "review_status",
    "reviewer_id",
    "reviewer_confirmed",
    "reviewed_at_utc",
    "manual_reviewer_notes",
]


def normalize_ground_truth_plate(raw_input: str) -> str:
    """
    Normalize human-entered registration text consistently:
    uppercase and strip whitespace/permitted separators (-, ., space).
    Does NOT apply heuristic character substitution (e.g. O->0),
    preserving the exact characters confirmed by the human reviewer.
    """
    if not raw_input:
        return ""
    return re.sub(r"[\s\-\.]+", "", raw_input.strip().upper())


def initialize_ground_truth_csv(
    benchmark_csv: Path = DEFAULT_BENCHMARK_CSV,
    output_csv: Path = DEFAULT_GROUND_TRUTH_CSV,
    val_dir: Path = DEFAULT_VAL_DIR,
    overwrite: bool = False,
) -> Path:
    """
    Create a clean ground-truth review CSV from the benchmark sample list.
    Preserves existing reviewed entries unless overwrite=True.
    Does not copy OCR predictions into ground-truth columns.
    """
    if not benchmark_csv.exists():
        raise FileNotFoundError(f"Benchmark CSV not found: {benchmark_csv}")

    existing_by_file: Dict[str, Dict[str, str]] = {}
    if output_csv.exists() and not overwrite:
        with open(output_csv, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                fname = row.get("image_filename", "").strip()
                if fname:
                    existing_by_file[fname] = row

    rows: List[Dict[str, str]] = []
    with open(benchmark_csv, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            fname = row.get("image_filename", "").strip()
            if not fname:
                continue
            if fname in existing_by_file:
                rows.append(existing_by_file[fname])
                continue

            img_path = val_dir / fname
            rows.append(
                {
                    "sample_index": row.get("sample_index", "").strip(),
                    "image_filename": fname,
                    "image_path": str(img_path),
                    "ground_truth_registration_raw": "",
                    "ground_truth_registration_normalized": "",
                    "ground_truth_is_readable": "PENDING",
                    "exclusion_reason": "",
                    "review_status": "PENDING",
                    "reviewer_id": "",
                    "reviewer_confirmed": "FALSE",
                    "reviewed_at_utc": "",
                    "manual_reviewer_notes": "",
                }
            )

    output_csv.parent.mkdir(parents=True, exist_ok=True)
    with open(output_csv, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=GROUND_TRUTH_FIELDNAMES)
        writer.writeheader()
        writer.writerows(rows)

    return output_csv


def interactive_review(
    ground_truth_csv: Path = DEFAULT_GROUND_TRUTH_CSV,
    reviewer_id: Optional[str] = None,
) -> None:
    """
    Interactive terminal review session.
    The reviewer must inspect the image externally and type the exact plate text
    or mark it EXCLUDE. OCR predictions are intentionally NOT shown or prefilled
    to prevent confirmation bias.
    """
    if not ground_truth_csv.exists():
        raise FileNotFoundError(
            f"Ground-truth CSV not found at {ground_truth_csv}. Run with --init first."
        )

    if not reviewer_id:
        reviewer_id = input("Enter Reviewer ID / Name: ").strip()
        if not reviewer_id:
            raise ValueError("Reviewer ID is required for auditability.")

    with open(ground_truth_csv, "r", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    updated = 0
    for row in rows:
        if row.get("review_status") in ("VERIFIED", "EXCLUDED") and row.get("reviewer_confirmed") == "TRUE":
            continue

        print("\n------------------------------------------------------------")
        print(f"Sample #{row['sample_index']}: {row['image_filename']}")
        print(f"Image Path: {row['image_path']}")
        print("Type exact plate text, 'EXCLUDE' if unreadable/occluded, 'SKIP' to leave pending, or 'QUIT' to save & exit.")
        entry = input("Ground-truth entry: ").strip()

        if entry.upper() == "QUIT":
            break
        if entry.upper() == "SKIP" or entry == "":
            continue

        if entry.upper() == "EXCLUDE":
            reason = input("Exclusion reason (e.g., severe_blur, occluded, too_small, non_plate): ").strip()
            confirm = input(f"Confirm EXCLUDE ({reason})? [y/N]: ").strip().lower()
            if confirm == "y":
                row["ground_truth_registration_raw"] = ""
                row["ground_truth_registration_normalized"] = ""
                row["ground_truth_is_readable"] = "EXCLUDE"
                row["exclusion_reason"] = reason or "unreadable"
                row["review_status"] = "EXCLUDED"
                row["reviewer_id"] = reviewer_id
                row["reviewer_confirmed"] = "TRUE"
                row["reviewed_at_utc"] = datetime.now(timezone.utc).isoformat()
                updated += 1
        else:
            norm = normalize_ground_truth_plate(entry)
            notes = input("Optional reviewer notes: ").strip()
            confirm = input(f"Confirm ground truth '{norm}' (raw: '{entry}')? [y/N]: ").strip().lower()
            if confirm == "y":
                row["ground_truth_registration_raw"] = entry
                row["ground_truth_registration_normalized"] = norm
                row["ground_truth_is_readable"] = "READABLE"
                row["exclusion_reason"] = ""
                row["review_status"] = "VERIFIED"
                row["reviewer_id"] = reviewer_id
                row["reviewer_confirmed"] = "TRUE"
                row["reviewed_at_utc"] = datetime.now(timezone.utc).isoformat()
                row["manual_reviewer_notes"] = notes
                updated += 1

    with open(ground_truth_csv, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=GROUND_TRUTH_FIELDNAMES)
        writer.writeheader()
        writer.writerows(rows)

    print(f"\nSaved {updated} reviewed record(s) to {ground_truth_csv}.")


def main() -> None:
    parser = argparse.ArgumentParser(description="SHEield AI PaddleOCR Ground-Truth Review Tool")
    parser.add_argument("--init", action="store_true", help="Initialize ocr_validation_ground_truth.csv from benchmark")
    parser.add_argument("--review", action="store_true", help="Run interactive human ground-truth review")
    parser.add_argument("--benchmark-csv", type=Path, default=DEFAULT_BENCHMARK_CSV)
    parser.add_argument("--ground-truth-csv", type=Path, default=DEFAULT_GROUND_TRUTH_CSV)
    parser.add_argument("--val-dir", type=Path, default=DEFAULT_VAL_DIR)
    parser.add_argument("--reviewer", type=str, default=None)
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing ground-truth CSV on --init")
    args = parser.parse_args()

    if args.init:
        out = initialize_ground_truth_csv(
            benchmark_csv=args.benchmark_csv,
            output_csv=args.ground_truth_csv,
            val_dir=args.val_dir,
            overwrite=args.overwrite,
        )
        print(f"Initialized ground-truth review sheet at: {out}")

    if args.review:
        interactive_review(ground_truth_csv=args.ground_truth_csv, reviewer_id=args.reviewer)

    if not args.init and not args.review:
        parser.print_help()


if __name__ == "__main__":
    main()
