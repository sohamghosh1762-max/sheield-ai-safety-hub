"""
SHEield AI - Plate Detection and OCR Pipeline
Combines fine-tuned YOLO11n number-plate detector with pretrained PaddleOCR
to detect vehicle number plates, crop regions, extract text, and normalize
registration numbers according to Indian RTO standards.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

# Load centralized ML config & cache env vars before third-party imports
_ML_DIR = str(Path(__file__).resolve().parent.parent)
if _ML_DIR not in sys.path:
    sys.path.insert(0, _ML_DIR)

from config import get_ml_config

_ML_CONFIG = get_ml_config()

try:
    import cv2  # type: ignore
except ImportError:  # pragma: no cover - optional in lightweight CI environments
    cv2 = None  # type: ignore

import numpy as np


def _require_cv2():
    if cv2 is None:
        raise ImportError(
            "OpenCV (cv2) is required for image loading and plate cropping. "
            "Install opencv-python-headless to run image inference."
        )
    return cv2

# Lazy global model caches
_DETECTOR = None
_OCR = None

BASE_DIR = _ML_CONFIG.backend_dir
DEFAULT_MODEL_PATH = _ML_CONFIG.plate_model_path


def get_detector(model_path: Optional[str | Path] = None):
    global _DETECTOR
    if _DETECTOR is None:
        from ultralytics import YOLO

        target_path = Path(model_path) if model_path else DEFAULT_MODEL_PATH
        if not target_path.exists():
            # Try alternate fallback path
            alt_path = BASE_DIR / "backend" / "ml" / "models" / "plate_detector_best.pt"
            if alt_path.exists():
                target_path = alt_path
            else:
                raise FileNotFoundError(f"Trained plate detector model not found at: {target_path}")

        _DETECTOR = YOLO(str(target_path))
    return _DETECTOR


def get_ocr():
    global _OCR
    if _OCR is None:
        from paddleocr import PaddleOCR

        # Initialize PaddleOCR with English language recognition
        _OCR = PaddleOCR(use_textline_orientation=True, lang="en")
    return _OCR


def load_image(image_input: Union[str, bytes, np.ndarray, Path]) -> np.ndarray:
    """Load image from file path, base64 data URI / string, raw bytes, or numpy array."""
    if isinstance(image_input, np.ndarray):
        return image_input

    cv2_mod = _require_cv2()

    if isinstance(image_input, (str, Path)):
        s_input = str(image_input)
        if s_input.startswith("data:image"):
            # Base64 data URI: data:image/jpeg;base64,...
            base64_data = s_input.split(",", 1)[1]
            img_bytes = base64.b64decode(base64_data)
            nparr = np.frombuffer(img_bytes, np.uint8)
            img = cv2_mod.imdecode(nparr, cv2_mod.IMREAD_COLOR)
            if img is None:
                raise ValueError("Failed to decode base64 image data URI.")
            return img

        # Local file path
        p = Path(s_input)
        if not p.exists():
            raise FileNotFoundError(f"Image file does not exist: {p}")
        img = cv2_mod.imread(str(p))
        if img is None:
            raise ValueError(f"Failed to read image from path: {p}")
        return img

    if isinstance(image_input, bytes):
        nparr = np.frombuffer(image_input, np.uint8)
        img = cv2_mod.imdecode(nparr, cv2_mod.IMREAD_COLOR)
        if img is None:
            raise ValueError("Failed to decode raw image bytes.")
        return img

    raise TypeError(f"Unsupported image input type: {type(image_input)}")


def crop_image_to_base64(crop_bgr: np.ndarray) -> str:
    """Encode cropped BGR image as a JPEG base64 data URI."""
    if crop_bgr is None or crop_bgr.size == 0:
        return ""
    cv2_mod = _require_cv2()
    success, buffer = cv2_mod.imencode(".jpg", crop_bgr, [int(cv2_mod.IMWRITE_JPEG_QUALITY), 90])
    if not success:
        return ""
    b64_str = base64.b64encode(buffer).decode("utf-8")
    return f"data:image/jpeg;base64,{b64_str}"


def normalize_indian_plate(raw_text: str) -> Tuple[str, bool, str]:
    """
    Normalize raw OCR text to Indian vehicle registration standards:
    1. Standard RTO: 2 State Letters + 1-2 District Digits + 0-3 Series Letters + 4 Registration Digits.
       e.g. WB06AB1234, DL1CAB1234, GJ13NN4241, MH12AB5678, HR26DQ5551.
    2. BH Series (Bharat Series): 2 Year Digits + 'BH' + 4 Registration Digits + 1-2 Series Letters.
       e.g. 22BH1234AA, 21BH6543B, 23BH9876C.
    Returns (normalized_plate, is_valid_format, format_type)
    where format_type is 'STANDARD_RTO', 'BH_SERIES', or 'UNCERTAIN'.
    """
    if not raw_text:
        return "", False, "UNCERTAIN"

    # 1. Clean all non-alphanumeric characters and uppercase
    cleaned = re.sub(r"[^A-Za-z0-9]", "", raw_text).upper()

    rto_pattern = re.compile(r"^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$")
    bh_pattern = re.compile(r"^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$")

    # 2. Conservatively strip standalone country identifier prefixes/suffixes ('INDIA' or 'IND')
    # Only strip when the remaining string is long enough to be a registration plate
    # or matches a valid Indian registration format, never touching arbitrary trailing letters.
    for aff in ("INDIA", "IND"):
        if cleaned.startswith(aff) and len(cleaned) - len(aff) >= 7:
            candidate = cleaned[len(aff):]
            if rto_pattern.match(candidate) or bh_pattern.match(candidate) or len(candidate) >= 8:
                cleaned = candidate
                break

    for aff in ("INDIA", "IND"):
        if cleaned.endswith(aff) and len(cleaned) - len(aff) >= 7:
            candidate = cleaned[:-len(aff)]
            if rto_pattern.match(candidate) or bh_pattern.match(candidate) or len(candidate) >= 8:
                cleaned = candidate
                break

    if rto_pattern.match(cleaned):
        return cleaned, True, "STANDARD_RTO"
    if bh_pattern.match(cleaned):
        return cleaned, True, "BH_SERIES"

    # 3. OCR character confusion corrections if close to format
    # Length typically 8 to 12
    if 7 <= len(cleaned) <= 12:
        chars = list(cleaned)
        char_to_letter = {"0": "O", "1": "I", "8": "B", "5": "S", "2": "Z", "6": "G"}
        char_to_digit = {"O": "0", "D": "0", "Q": "0", "I": "1", "L": "1", "Z": "2", "S": "5", "B": "8", "G": "6"}

        # Check for BH series variant: e.g. "228H1234AA" where 'B' was read as '8'
        if len(chars) >= 4 and "".join(chars[2:4]) in ("BH", "8H", "B4", "84"):
            chars_bh = list(chars)
            for i in (0, 1):
                if chars_bh[i] in char_to_digit:
                    chars_bh[i] = char_to_digit[chars_bh[i]]
            chars_bh[2] = "B"
            chars_bh[3] = "H"
            for i in range(4, min(8, len(chars_bh))):
                if chars_bh[i] in char_to_digit:
                    chars_bh[i] = char_to_digit[chars_bh[i]]
            cand_bh = "".join(chars_bh)
            if bh_pattern.match(cand_bh):
                return cand_bh, True, "BH_SERIES"

        # Attempt standard state code fix
        chars_rto = list(chars)
        if len(chars_rto) >= 2:
            if chars_rto[0] in char_to_letter:
                chars_rto[0] = char_to_letter[chars_rto[0]]
            if chars_rto[1] in char_to_letter:
                chars_rto[1] = char_to_letter[chars_rto[1]]

        # Last 4 chars: should be digits
        if len(chars_rto) >= 4:
            for i in range(-4, 0):
                if chars_rto[i] in char_to_digit:
                    chars_rto[i] = char_to_digit[chars_rto[i]]

        candidate_rto = "".join(chars_rto)
        if rto_pattern.match(candidate_rto):
            return candidate_rto, True, "STANDARD_RTO"

    return cleaned, False, "UNCERTAIN"


def extract_plate_text_with_ocr(crop_bgr: np.ndarray, ocr_engine: Any) -> Tuple[str, str, float, bool, str]:
    """
    Run PaddleOCR on a cropped plate region.
    Returns (raw_text, normalized_text, average_ocr_confidence, is_valid_format, format_type).
    """
    if crop_bgr is None or crop_bgr.size == 0:
        return "", "", 0.0, False, "UNCERTAIN"

    # Ensure crop has minimum dimension for OCR
    h, w = crop_bgr.shape[:2]
    if h < 32 or w < 64:
        cv2_mod = _require_cv2()
        scale = max(32 / max(h, 1), 64 / max(w, 1))
        crop_bgr = cv2_mod.resize(crop_bgr, (int(w * scale), int(h * scale)), interpolation=cv2_mod.INTER_CUBIC)

    try:
        ocr_res = ocr_engine.ocr(crop_bgr)
    except Exception as e:
        return "", "", 0.0, False, "UNCERTAIN"

    if not ocr_res:
        return "", "", 0.0, False, "UNCERTAIN"

    texts: List[str] = []
    scores: List[float] = []

    if isinstance(ocr_res, list) and len(ocr_res) > 0:
        first_item = ocr_res[0]
        if isinstance(first_item, dict):
            rec_texts = first_item.get("rec_texts", [])
            rec_scores = first_item.get("rec_scores", [])
            for t, s in zip(rec_texts, rec_scores):
                if t and str(t).strip():
                    texts.append(str(t).strip())
                    scores.append(float(s))
        elif isinstance(first_item, list):
            for line in first_item:
                if len(line) >= 2 and isinstance(line[1], (list, tuple)) and len(line[1]) >= 2:
                    t, s = line[1][0], line[1][1]
                    if t and str(t).strip():
                        texts.append(str(t).strip())
                        scores.append(float(s))

    raw_text = " ".join(texts).strip()
    avg_score = float(np.mean(scores)) if scores else 0.0
    normalized_reg, is_valid_format, format_type = normalize_indian_plate(raw_text)

    return raw_text, normalized_reg, avg_score, is_valid_format, format_type


def process_plate_detection_pipeline(
    image_input: Union[str, bytes, np.ndarray, Path],
    conf_threshold: Optional[float] = None,
    model_path: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """
    Main end-to-end inference function:
    1. Detects vehicle plates using YOLO11n checkpoint.
    2. Crops detected plates with boundary safety.
    3. Runs PaddleOCR on each crop.
    4. Normalizes text and ranks detections.
    """
    if conf_threshold is None:
        conf_threshold = _ML_CONFIG.plate_detector_conf
    img = load_image(image_input)
    img_h, img_w = img.shape[:2]

    detector = get_detector(model_path)
    ocr_engine = get_ocr()

    # Step 1: Detect plates
    results = detector(img, conf=conf_threshold, verbose=False)[0]
    boxes = results.boxes

    if len(boxes) == 0:
        return {
            "success": False,
            "status": "NO_PLATE_DETECTED",
            "message": "No vehicle number plate was detected in the provided image.",
            "total_plates_detected": 0,
            "primary_plate": None,
            "all_plates": [],
        }

    detected_candidates = []

    # Sort boxes by detection confidence descending
    sorted_indices = sorted(range(len(boxes)), key=lambda i: float(boxes[i].conf[0]), reverse=True)

    for idx in sorted_indices:
        b = boxes[idx]
        det_conf = float(b.conf[0])
        xyxy = [int(val) for val in b.xyxy[0]]
        x1, y1, x2, y2 = xyxy

        # Add small padding (5%) for OCR margin
        pad_x = int((x2 - x1) * 0.05)
        pad_y = int((y2 - y1) * 0.05)
        crop_x1 = max(0, x1 - pad_x)
        crop_y1 = max(0, y1 - pad_y)
        crop_x2 = min(img_w, x2 + pad_x)
        crop_y2 = min(img_h, y2 + pad_y)

        crop_bgr = img[crop_y1:crop_y2, crop_x1:crop_x2]
        crop_base64 = crop_image_to_base64(crop_bgr)

        # Step 2: OCR on crop
        raw_text, normalized_reg, ocr_conf, is_valid_fmt, format_type = extract_plate_text_with_ocr(crop_bgr, ocr_engine)

        candidate = {
            "bbox": [x1, y1, x2, y2],
            "crop_bbox": [crop_x1, crop_y1, crop_x2, crop_y2],
            "detection_confidence": round(det_conf, 4),
            "ocr_confidence": round(ocr_conf, 4),
            "raw_text": raw_text,
            "normalized_registration": normalized_reg,
            "is_valid_format": is_valid_fmt,
            "format_type": format_type,
            "crop_base64": crop_base64,
            "readable": bool(normalized_reg and ocr_conf >= _ML_CONFIG.ocr_min_confidence),
        }
        detected_candidates.append(candidate)

    # Select primary plate:
    # Prefer readable plate with valid format and highest combined confidence
    readable_candidates = [c for c in detected_candidates if c["readable"]]
    if readable_candidates:
        # Sort by validity then ocr_confidence * det_conf
        primary_plate = max(
            readable_candidates,
            key=lambda c: (1 if c["is_valid_format"] else 0, c["ocr_confidence"] * c["detection_confidence"]),
        )
        status = "SUCCESS"
        message = f"Detected number plate: {primary_plate['normalized_registration']}"
    else:
        # Plates were detected by YOLO, but OCR could not read alphanumeric characters
        primary_plate = detected_candidates[0]
        status = "UNREADABLE_TEXT"
        message = "Number plate was located, but text could not be clearly read from the crop. Please verify or enter manually."

    return {
        "success": True,
        "status": status,
        "message": message,
        "total_plates_detected": len(detected_candidates),
        "primary_plate": primary_plate,
        "all_plates": detected_candidates,
    }


def main():
    parser = argparse.ArgumentParser(description="SHEield AI Number Plate Detection and OCR Pipeline.")
    parser.add_argument("--image", type=str, required=True, help="Path to input image file, base64 string, or '-' for stdin")
    parser.add_argument("--model", type=str, default=None, help="Path to YOLO11n weights (best.pt)")
    parser.add_argument("--conf", type=float, default=0.25, help="Detection confidence threshold")
    parser.add_argument("--json", action="store_true", help="Output pure JSON")
    parser.add_argument("--no-crop-base64", action="store_true", help="Omit full base64 image strings from JSON")

    args = parser.parse_args()

    image_source: Union[str, bytes] = args.image
    if args.image == "-":
        image_source = sys.stdin.buffer.read()

    result = process_plate_detection_pipeline(
        image_input=image_source,
        conf_threshold=args.conf,
        model_path=args.model,
    )

    if args.json:
        output_copy = json.loads(json.dumps(result))
        if args.no_crop_base64:
            if output_copy.get("primary_plate") and "crop_base64" in output_copy["primary_plate"]:
                output_copy["primary_plate"]["crop_base64"] = (
                    output_copy["primary_plate"]["crop_base64"][:60] + "... [truncated]"
                    if output_copy["primary_plate"]["crop_base64"]
                    else ""
                )
            for p in output_copy.get("all_plates", []):
                if "crop_base64" in p:
                    p["crop_base64"] = p["crop_base64"][:60] + "... [truncated]" if p["crop_base64"] else ""
        print(json.dumps(output_copy, indent=2))
    else:
        print("\n========================================================")
        print("         SHEIELD AI RIDE VERIFICATION OCR OUTPUT        ")
        print("========================================================")
        print(f"Status:                 {result['status']}")
        print(f"Total Plates Detected:  {result['total_plates_detected']}")
        if result["primary_plate"]:
            p = result["primary_plate"]
            print(f"Bounding Box:           {p['bbox']}")
            print(f"Detection Confidence:   {p['detection_confidence'] * 100:.2f}%")
            print(f"OCR Confidence:         {p['ocr_confidence'] * 100:.2f}%")
            print(f"Raw OCR Text:           '{p['raw_text']}'")
            print(f"Normalized Plate:       '{p['normalized_registration']}'")
            print(f"Valid RTO Format:       {'YES' if p['is_valid_format'] else 'NO'}")
        print("========================================================\n")


if __name__ == "__main__":
    main()
