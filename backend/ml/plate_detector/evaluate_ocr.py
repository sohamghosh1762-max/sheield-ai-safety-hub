"""
SHEield AI - Comprehensive PaddleOCR Evaluation & Confusion Analysis
Evaluates PaddleOCR predictions against human-verified ground truth in
ocr_validation_ground_truth.csv.

Strict Honesty Policy:
- Never fabricates ground-truth labels or evaluation metrics.
- Reports EVALUATION_PENDING when no verified readable ground-truth samples exist.
- Separates baseline vs. enhanced preprocessing comparisons on identical images.
"""

from __future__ import annotations

import argparse
import csv
import difflib
import json
import os
import statistics
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib")
os.environ.setdefault("YOLO_CONFIG_DIR", "/tmp/Ultralytics")
os.environ.setdefault("PADDLE_HOME", "/tmp/paddle")
os.environ.setdefault("PADDLE_PDX_CACHE_HOME", "/tmp/paddlex")
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.ml.plate_detector.benchmark_ocr import compute_cer, levenshtein_distance
from backend.ml.plate_detector.review_ocr_ground_truth import normalize_ground_truth_plate

DEFAULT_BENCHMARK_CSV = Path("backend/ml/plate_detector/experiments/ocr_validation_sample_benchmark.csv")
DEFAULT_GROUND_TRUTH_CSV = Path("backend/ml/plate_detector/ocr_validation_ground_truth.csv")
DEFAULT_REPORT_JSON = Path("backend/ml/plate_detector/ocr_evaluation_report.json")

TARGET_CONFUSION_PAIRS = [("O", "0"), ("0", "O"), ("I", "1"), ("1", "I"), ("B", "8"), ("8", "B"), ("S", "5"), ("5", "S")]


def compute_wer(predicted_raw: str, gt_raw: str) -> float:
    """Compute Word Error Rate on whitespace-tokenized strings."""
    pred_tokens = predicted_raw.strip().upper().split()
    gt_tokens = gt_raw.strip().upper().split()
    if not gt_tokens and not pred_tokens:
        return 0.0
    if not gt_tokens:
        return 1.0
    dist = levenshtein_distance_seq(pred_tokens, gt_tokens)
    return min(1.0, dist / len(gt_tokens))


def levenshtein_distance_seq(seq1: List[str], seq2: List[str]) -> int:
    if len(seq1) < len(seq2):
        return levenshtein_distance_seq(seq2, seq1)
    if not seq2:
        return len(seq1)
    prev = list(range(len(seq2) + 1))
    for i, a in enumerate(seq1):
        curr = [i + 1]
        for j, b in enumerate(seq2):
            curr.append(min(prev[j + 1] + 1, curr[j] + 1, prev[j] + (a != b)))
        prev = curr
    return prev[-1]


def analyze_character_confusions(pairs: List[Tuple[str, str]]) -> Dict[str, Any]:
    """
    Align (predicted_normalized, ground_truth_normalized) pairs with SequenceMatcher
    to extract exact character-level substitutions, insertions, deletions, and
    high-risk Indian-plate confusion pairs (O/0, I/1, B/8, S/5).
    """
    substitutions: Counter[str] = Counter()
    insertions: Counter[str] = Counter()
    deletions: Counter[str] = Counter()

    for pred, gt in pairs:
        matcher = difflib.SequenceMatcher(None, gt, pred)
        for tag, i1, i2, j1, j2 in matcher.get_opcodes():
            if tag == "replace":
                gt_seg = gt[i1:i2]
                pred_seg = pred[j1:j2]
                for g_ch, p_ch in zip(gt_seg, pred_seg):
                    substitutions[f"{g_ch}->{p_ch}"] += 1
                if len(gt_seg) > len(pred_seg):
                    for g_ch in gt_seg[len(pred_seg):]:
                        deletions[g_ch] += 1
                elif len(pred_seg) > len(gt_seg):
                    for p_ch in pred_seg[len(gt_seg):]:
                        insertions[p_ch] += 1
            elif tag == "delete":
                for g_ch in gt[i1:i2]:
                    deletions[g_ch] += 1
            elif tag == "insert":
                for p_ch in pred[j1:j2]:
                    insertions[p_ch] += 1

    tracked_pairs = {
        f"{gt_c}->{pred_c}": substitutions.get(f"{gt_c}->{pred_c}", 0)
        for gt_c, pred_c in TARGET_CONFUSION_PAIRS
    }

    return {
        "tracked_high_risk_confusions": tracked_pairs,
        "top_substitutions": dict(substitutions.most_common(15)),
        "top_deletions": dict(deletions.most_common(10)),
        "top_insertions": dict(insertions.most_common(10)),
    }


def preprocess_plate_crop_enhanced(crop_bgr: Any) -> Any:
    """
    Candidate enhanced preprocessing for low-contrast / night / skewed plates:
    1. Upscale small crops to >= 48x96 using bicubic interpolation.
    2. Apply CLAHE on L-channel in LAB color space for lighting normalization.
    3. Gentle bilateral filtering to suppress sensor noise while preserving edges.
    4. Add 8px white border padding for PaddleOCR text-box boundary stability.
    """
    import cv2

    h, w = crop_bgr.shape[:2]
    if h < 48 or w < 96:
        scale = max(48 / max(h, 1), 96 / max(w, 1))
        crop_bgr = cv2.resize(crop_bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC)

    lab = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    l_eq = clahe.apply(l_ch)
    merged = cv2.cvtColor(cv2.merge((l_eq, a_ch, b_ch)), cv2.COLOR_LAB2BGR)
    denoised = cv2.bilateralFilter(merged, d=5, sigmaColor=35, sigmaSpace=35)
    padded = cv2.copyMakeBorder(denoised, 8, 8, 8, 8, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    return padded


def evaluate_ocr_from_files(
    ground_truth_csv: Path = DEFAULT_GROUND_TRUTH_CSV,
    benchmark_csv: Path = DEFAULT_BENCHMARK_CSV,
    output_json: Path = DEFAULT_REPORT_JSON,
    run_live_latency: bool = False,
    compare_preprocessing: bool = False,
) -> Dict[str, Any]:
    """
    Evaluate OCR accuracy, CER, WER, format validity, latency, and confusion matrix
    from verified ground truth. Returns EVALUATION_PENDING if no reviewed readable
    ground-truth rows are present.
    """
    if not ground_truth_csv.exists():
        raise FileNotFoundError(f"Ground-truth CSV not found: {ground_truth_csv}")
    if not benchmark_csv.exists():
        raise FileNotFoundError(f"Benchmark CSV not found: {benchmark_csv}")

    gt_rows: Dict[str, Dict[str, str]] = {}
    with open(ground_truth_csv, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            fname = row.get("image_filename", "").strip()
            if fname:
                gt_rows[fname] = row

    pred_rows: Dict[str, Dict[str, str]] = {}
    with open(benchmark_csv, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            fname = row.get("image_filename", "").strip()
            if fname:
                pred_rows[fname] = row

    total_samples = len(gt_rows)
    reviewed_readable: List[Tuple[str, Dict[str, str], Dict[str, str]]] = []
    excluded_count = 0
    pending_count = 0

    for fname, gt in gt_rows.items():
        status = gt.get("review_status", "PENDING").strip().upper()
        confirmed = gt.get("reviewer_confirmed", "FALSE").strip().upper() == "TRUE"
        readable_flag = gt.get("ground_truth_is_readable", "PENDING").strip().upper()
        gt_norm = normalize_ground_truth_plate(gt.get("ground_truth_registration_normalized") or gt.get("ground_truth_registration_raw", ""))

        if status == "EXCLUDED" or readable_flag == "EXCLUDE":
            excluded_count += 1
        elif status == "VERIFIED" and confirmed and readable_flag == "READABLE" and gt_norm:
            reviewed_readable.append((fname, gt, pred_rows.get(fname, {})))
        else:
            pending_count += 1

    # Measure live pipeline latency if requested and images exist
    latencies_ms: List[float] = []
    ab_comparison: Optional[Dict[str, Any]] = None
    if run_live_latency or compare_preprocessing:
        from backend.ml.plate_detector.pipeline import (
            extract_plate_text_with_ocr,
            get_detector,
            get_ocr,
            load_image,
            process_plate_detection_pipeline,
        )

        detector = get_detector()
        ocr_engine = get_ocr()
        baseline_valid = 0
        enhanced_valid = 0
        tested_imgs = 0

        for fname, gt in gt_rows.items():
            img_path = Path(gt.get("image_path", ""))
            if not img_path.exists():
                continue
            tested_imgs += 1
            t0 = time.perf_counter()
            res = process_plate_detection_pipeline(img_path, conf_threshold=0.25)
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)
            primary = res.get("primary_plate") or {}
            if primary.get("is_valid_format"):
                baseline_valid += 1

            if compare_preprocessing:
                img = load_image(img_path)
                det = detector(img, conf=0.25, verbose=False)[0]
                if len(det.boxes) > 0:
                    x1, y1, x2, y2 = [int(v) for v in det.boxes[0].xyxy[0]]
                    crop = img[max(0, y1):y2, max(0, x1):x2]
                    enh_crop = preprocess_plate_crop_enhanced(crop)
                    _, _, _, enh_fmt_ok, _ = extract_plate_text_with_ocr(enh_crop, ocr_engine)
                    if enh_fmt_ok:
                        enhanced_valid += 1

        if compare_preprocessing and tested_imgs > 0:
            ab_comparison = {
                "images_tested": tested_imgs,
                "baseline_valid_rto_format_count": baseline_valid,
                "enhanced_preprocessing_valid_rto_format_count": enhanced_valid,
                "note": "Format validity comparison only; exact accuracy requires verified ground truth.",
            }

    if len(reviewed_readable) == 0:
        report: Dict[str, Any] = {
            "evaluation_timestamp_utc": datetime.now(timezone.utc).isoformat(),
            "status": "EVALUATION_PENDING",
            "reason": "No human-verified readable ground-truth samples are available yet.",
            "sample_summary": {
                "total_samples": total_samples,
                "reviewed_readable_count": 0,
                "reviewed_excluded_count": excluded_count,
                "pending_review_count": pending_count,
            },
            "metrics": {
                "character_error_rate_mean": None,
                "character_error_rate_micro": None,
                "exact_match_accuracy_percent": None,
                "character_level_accuracy_percent": None,
                "word_error_rate_mean": None,
                "invalid_registration_format_rate_percent": None,
            },
            "latency_ms": {
                "samples_timed": len(latencies_ms),
                "mean_ms": round(statistics.mean(latencies_ms), 2) if latencies_ms else None,
                "median_ms": round(statistics.median(latencies_ms), 2) if latencies_ms else None,
            },
            "confusion_analysis": None,
            "preprocessing_ab_comparison": ab_comparison,
            "fine_tuning_recommendation": {
                "fine_tuning_performed": False,
                "reason": "Insufficient verified labelled plate crops (< 200 minimum). Use preprocessing improvements and collect >= 200 verified crops before fine-tuning PaddleOCR recognition.",
            },
        }
    else:
        cers: List[float] = []
        wers: List[float] = []
        total_edit_dist = 0
        total_gt_chars = 0
        exact_matches = 0
        invalid_format_count = 0
        aligned_pairs: List[Tuple[str, str]] = []
        per_sample: List[Dict[str, Any]] = []

        for fname, gt, pred in reviewed_readable:
            gt_norm = normalize_ground_truth_plate(
                gt.get("ground_truth_registration_normalized") or gt.get("ground_truth_registration_raw", "")
            )
            gt_raw = gt.get("ground_truth_registration_raw", "").strip() or gt_norm
            pred_norm = normalize_ground_truth_plate(pred.get("predicted_registration", ""))
            pred_raw = pred.get("raw_ocr_text", "")
            is_valid_fmt = pred.get("is_valid_format", "").strip().upper() == "TRUE"

            if not is_valid_fmt:
                invalid_format_count += 1

            cer = compute_cer(pred_norm, gt_norm)
            wer = compute_wer(pred_raw, gt_raw)
            edit_dist = levenshtein_distance(pred_norm, gt_norm)
            is_exact = pred_norm == gt_norm

            cers.append(cer)
            wers.append(wer)
            total_edit_dist += edit_dist
            total_gt_chars += max(len(gt_norm), 1)
            if is_exact:
                exact_matches += 1
            aligned_pairs.append((pred_norm, gt_norm))

            per_sample.append(
                {
                    "image_filename": fname,
                    "ground_truth": gt_norm,
                    "predicted": pred_norm,
                    "exact_match": is_exact,
                    "cer": round(cer, 4),
                    "wer": round(wer, 4),
                    "is_valid_format": is_valid_fmt,
                }
            )

        n_eval = len(reviewed_readable)
        mean_cer = statistics.mean(cers)
        micro_cer = total_edit_dist / max(total_gt_chars, 1)
        exact_acc = (exact_matches / n_eval) * 100.0
        char_acc = max(0.0, (1.0 - micro_cer) * 100.0)

        report = {
            "evaluation_timestamp_utc": datetime.now(timezone.utc).isoformat(),
            "status": "EVALUATED",
            "sample_summary": {
                "total_samples": total_samples,
                "reviewed_readable_count": n_eval,
                "reviewed_excluded_count": excluded_count,
                "pending_review_count": pending_count,
            },
            "metrics": {
                "character_error_rate_mean": round(mean_cer, 4),
                "character_error_rate_micro": round(micro_cer, 4),
                "exact_match_accuracy_percent": round(exact_acc, 2),
                "character_level_accuracy_percent": round(char_acc, 2),
                "word_error_rate_mean": round(statistics.mean(wers), 4),
                "invalid_registration_format_rate_percent": round((invalid_format_count / n_eval) * 100.0, 2),
            },
            "latency_ms": {
                "samples_timed": len(latencies_ms),
                "mean_ms": round(statistics.mean(latencies_ms), 2) if latencies_ms else None,
                "median_ms": round(statistics.median(latencies_ms), 2) if latencies_ms else None,
            },
            "confusion_analysis": analyze_character_confusions(aligned_pairs),
            "per_sample_results": per_sample,
            "preprocessing_ab_comparison": ab_comparison,
            "fine_tuning_recommendation": {
                "fine_tuning_performed": False,
                "reason": "Fine-tuning requires >= 200 verified labelled plate crops in an independent train split."
                if n_eval < 200
                else "Dataset size sufficient for controlled PaddleOCR recognition fine-tuning.",
            },
        }

    output_json.parent.mkdir(parents=True, exist_ok=True)
    with open(output_json, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="SHEield AI PaddleOCR Evaluation & Confusion Analysis")
    parser.add_argument("--ground-truth-csv", type=Path, default=DEFAULT_GROUND_TRUTH_CSV)
    parser.add_argument("--benchmark-csv", type=Path, default=DEFAULT_BENCHMARK_CSV)
    parser.add_argument("--output-json", type=Path, default=DEFAULT_REPORT_JSON)
    parser.add_argument("--run-live-latency", action="store_true")
    parser.add_argument("--compare-preprocessing", action="store_true")
    args = parser.parse_args()

    report = evaluate_ocr_from_files(
        ground_truth_csv=args.ground_truth_csv,
        benchmark_csv=args.benchmark_csv,
        output_json=args.output_json,
        run_live_latency=args.run_live_latency,
        compare_preprocessing=args.compare_preprocessing,
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
