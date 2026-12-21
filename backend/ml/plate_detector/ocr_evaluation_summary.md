# SHEield AI — PaddleOCR Evaluation & Validation Summary

## 1. Active Pipeline Verification
- **YOLO11n Detector** (`backend/ml/models/plate_detector_best.pt`) is already evaluated on the held-out test split (`802` images, `852` boxes): **Precision `97.12%`**, **Recall `94.83%`**, **mAP@50 `97.41%`**, **mAP@50–95 `68.15%`**.
- **PaddleOCR Integration Confirmed**: `src/lib/dashboard.server.ts` (`scanNumberPlate`) executes `backend/ml/plate_detector/pipeline.py`, which loads `YOLO` and `PaddleOCR(use_textline_orientation=True, lang="en")` in `get_ocr()`.
- **Preprocessing & Normalization**: `extract_plate_text_with_ocr()` upscales small crops (`h < 32` or `w < 64` via `cv2.INTER_CUBIC`), runs `ocr_engine.ocr(crop_bgr)`, and normalizes text via `normalize_indian_plate()` (`STANDARD_RTO` and `BH_SERIES`, stripping `IND`/`INDIA` prefixes and applying positional confusion fixes).

## 2. Manual Ground-Truth Review Workflow
- **Script**: `backend/ml/plate_detector/review_ocr_ground_truth.py`
- **Review Sheet**: `backend/ml/plate_detector/ocr_validation_ground_truth.csv`
- **Design Guarantees**:
  - Original images and OCR predictions (`experiments/ocr_validation_sample_benchmark.csv`) are preserved separately.
  - Interactive review (`--review`) never displays or pre-fills OCR predictions to avoid confirmation bias.
  - Records `ground_truth_registration_raw`, `ground_truth_registration_normalized`, `ground_truth_is_readable` (`READABLE` / `EXCLUDE` / `PENDING`), `review_status`, `reviewer_id`, `reviewer_confirmed`, and `reviewed_at_utc`.
  - Normalizes whitespace and permitted separators (`-`, `.`, space) without altering human-verified characters.

## 3. Current Evaluation Status: `EVALUATION_PENDING`
- **Report**: `backend/ml/plate_detector/ocr_evaluation_report.json`
- **Sample Summary**: `10` total sampled validation images (`seed=42`), `0` reviewed readable, `0` excluded, `10` pending manual review.
- **Metrics**: `EVALUATION_PENDING` (`null` for CER, Exact Match Accuracy, Character-Level Accuracy, WER, Invalid Format Rate, and Confusion Matrix until a human reviewer verifies `ocr_validation_ground_truth.csv`).
- Once reviewed, run:
  ```bash
  .venv/bin/python backend/ml/plate_detector/evaluate_ocr.py --run-live-latency --compare-preprocessing
  ```
  This computes CER, Exact Match Accuracy, Character Accuracy, WER, Invalid Format Rate, Latency (`mean`/`median`), SequenceMatcher confusion analysis (`O/0`, `I/1`, `B/8`, `S/5`), and baseline vs. enhanced preprocessing (`CLAHE + bilateral denoise + border padding`) A/B comparison on identical images.

## 4. Dataset Expansion Plan (>= 200 Diverse Indian Plates)
To move beyond the 10-image pilot sample and enable statistical validation (and future recognition fine-tuning), collect **>= 200** genuinely captured, human-verified plate images stratified across:
1. **Lighting Conditions**: Bright midday sun/glare (`>= 40`), overcast/shade (`>= 40`), dusk/low-light (`>= 40`), night with headlamp/streetlamp bloom (`>= 40`), rain/wet-plate reflections (`>= 40`).
2. **Camera Angles**: Frontal (`0°–10°`), moderate oblique (`15°–30°`), steep angle (`30°–45°`).
3. **Motion Blur & Quality**: Stationary clear shots, mild approach/departure motion blur, partial dirt/frame occlusion.
4. **Plate Sizes & Distances**: Close (`1–2 m`, wide crop), medium (`3–5 m`), far (`6–10 m`, small crop `< 64px` wide).
5. **Indian Formats**: Standard RTO (`WB06AB1234`, `DL1CAB1234`, two-line commercial yellow plates, white private HSRP plates) and Bharat Series (`22BH1234AA`).
6. **Leakage-Free Splitting**: Group by vehicle/capture session and perceptual hash (`dhash`/`phash`) before splitting into **Train (70% / >=140)**, **Validation (15% / >=30)**, and **Held-Out Test (15% / >=30)** so burst frames of the same vehicle never cross splits.

## 5. Preprocessing vs. Fine-Tuning Decision
- **No fine-tuning performed**: Fine-tuning PaddleOCR recognition requires `>= 200` (ideally `500+`) verified, cropped, single-line/two-line plate images. Training on fewer samples risks overfitting and degrading general character recognition.
- **Immediate non-destructive path**: `evaluate_ocr.py` provides `preprocess_plate_crop_enhanced()` (bicubic upscale to `>= 48x96`, LAB-space CLAHE contrast normalization, bilateral denoising, 8px border padding) and `--compare-preprocessing` to benchmark preprocessing gains against the baseline on identical test images once ground truth is verified.
