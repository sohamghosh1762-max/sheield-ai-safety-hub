"""
SHEield AI — ML Model Artifact Acquisition & Integrity Validation

Ensures reproducible inference by validating model existence, readability,
non-zero size, SHA-256 checksum, version, feature schema compatibility,
and required sklearn estimator methods before loading.

Never fabricates model files or triggers automatic background retraining.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

import joblib

from dataset_loader import BASE_DIR, FEATURE_COLUMNS

REGISTRY_PATH = Path(BASE_DIR) / "ml" / "models" / "model_registry.json"
DEFAULT_MODEL_PATH = Path(BASE_DIR) / "ml" / "models" / "safety_risk_model.joblib"


def compute_sha256(file_path: str | Path) -> str:
    """Compute SHA-256 hex digest of a file in 64 KB chunks."""
    h = hashlib.sha256()
    with Path(file_path).open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_registry_entry(
    model_key: str = "safety_risk_ensemble",
    registry_path: str | Path = REGISTRY_PATH,
) -> Optional[Dict[str, Any]]:
    """Load model metadata entry from model_registry.json if present."""
    path = Path(registry_path)
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return (data.get("models") or {}).get(model_key)


def validate_model_artifact(
    artifact_path: str | Path = DEFAULT_MODEL_PATH,
    registry_entry: Optional[Dict[str, Any]] = None,
    expected_features: Optional[Iterable[str]] = FEATURE_COLUMNS,
    verify_checksum: bool = True,
) -> Dict[str, Any]:
    """
    Validate model artifact existence, readability, size, SHA-256 checksum,
    bundle structure, version, feature schema, and estimator interface.
    Raises FileNotFoundError or ValueError on any integrity/compatibility failure.
    """
    path = Path(artifact_path)
    if not path.exists():
        raise FileNotFoundError(
            f"Required model artifact not found at '{path}'. "
            "Automated background retraining during inference is disabled to preserve reproducible artifacts."
        )
    if not path.is_file():
        raise ValueError(f"Model artifact path '{path}' is not a regular file.")

    size_bytes = path.stat().st_size
    if size_bytes <= 0:
        raise ValueError(f"Model artifact '{path}' is empty (0 bytes).")

    actual_sha256 = compute_sha256(path)

    reg = registry_entry if registry_entry is not None else load_registry_entry()
    if verify_checksum and reg and reg.get("artifact_sha256"):
        expected_sha = str(reg["artifact_sha256"]).strip().lower()
        if actual_sha256.lower() != expected_sha:
            raise ValueError(
                f"Artifact SHA-256 mismatch for '{path}': expected {expected_sha}, got {actual_sha256}."
            )

    try:
        bundle = joblib.load(path)
    except Exception as exc:
        raise ValueError(f"Failed to deserialize model artifact '{path}': {exc}") from exc

    if not isinstance(bundle, dict):
        raise ValueError(f"Model artifact '{path}' must deserialize to a dict bundle.")

    for required_key in ("model", "feature_columns"):
        if required_key not in bundle or bundle[required_key] is None:
            raise ValueError(f"Model artifact '{path}' is missing required key '{required_key}'.")

    model = bundle["model"]
    if not (hasattr(model, "predict") and hasattr(model, "predict_proba")):
        raise ValueError(
            f"Model object in '{path}' does not implement required predict/predict_proba methods."
        )

    expected_version = reg.get("model_version") if reg else None
    actual_version = bundle.get("version")
    if expected_version and actual_version and str(actual_version) != str(expected_version):
        raise ValueError(
            f"Incompatible model version in '{path}': expected '{expected_version}', got '{actual_version}'."
        )

    if expected_features is not None:
        exp_list = list(expected_features)
        act_list = list(bundle["feature_columns"])
        if act_list != exp_list:
            raise ValueError(
                f"Incompatible feature schema in '{path}': expected {exp_list}, got {act_list}."
            )

    return bundle


def acquire_model_artifact(
    artifact_path: str | Path = DEFAULT_MODEL_PATH,
    download_url: Optional[str] = None,
    registry_entry: Optional[Dict[str, Any]] = None,
    expected_features: Optional[Iterable[str]] = FEATURE_COLUMNS,
    timeout_seconds: int = 30,
) -> Dict[str, Any]:
    """
    Acquire and validate the approved model artifact without retraining.
    - If already present locally and valid, returns PRESENT_AND_VALID.
    - If download_url is provided, downloads to a temp file, verifies SHA-256 &
      bundle compatibility, and atomically moves into place.
    - Otherwise returns UNAVAILABLE (never fabricates a placeholder).
    """
    path = Path(artifact_path)
    reg = registry_entry if registry_entry is not None else load_registry_entry()

    if path.exists():
        validate_model_artifact(path, registry_entry=reg, expected_features=expected_features)
        return {
            "status": "PRESENT_AND_VALID",
            "artifact_path": str(path),
            "sha256": compute_sha256(path),
            "version": reg.get("model_version") if reg else None,
        }

    url = (download_url or os.getenv("MODEL_ARTIFACT_URL") or "").strip()
    if not url:
        return {
            "status": "MODEL_ARTIFACT_UNAVAILABLE",
            "artifact_path": str(path),
            "reason": "Artifact absent and MODEL_ARTIFACT_URL is not configured.",
        }

    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".joblib.tmp")

    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "SHEield-AI-Artifact-Manager/1.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            if getattr(resp, "status", 200) >= 400:
                raise RuntimeError(f"HTTP {resp.status} while downloading model artifact.")
            data = resp.read()
        if not data:
            raise RuntimeError("Downloaded model artifact is empty (0 bytes).")
        tmp_path.write_bytes(data)
        validate_model_artifact(tmp_path, registry_entry=reg, expected_features=expected_features)
        tmp_path.replace(path)
        return {
            "status": "ACQUIRED_AND_VALID",
            "artifact_path": str(path),
            "sha256": compute_sha256(path),
            "version": reg.get("model_version") if reg else None,
        }
    except (urllib.error.URLError, urllib.error.HTTPError, OSError, ValueError, RuntimeError) as exc:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise RuntimeError(f"Model artifact acquisition failed: {exc}") from exc


def main() -> None:
    parser = argparse.ArgumentParser(description="SHEield AI ML Model Artifact Manager")
    parser.add_argument("--action", choices=["acquire", "validate", "readiness"], required=True)
    parser.add_argument("--path", default=str(DEFAULT_MODEL_PATH))
    parser.add_argument("--url", default=None)
    args = parser.parse_args()

    if args.action == "acquire":
        res = acquire_model_artifact(args.path, download_url=args.url)
        print(json.dumps(res, indent=2))
        return

    if args.action in {"validate", "readiness"}:
        bundle = validate_model_artifact(args.path)
        print(
            json.dumps(
                {
                    "status": "VALID",
                    "artifact_path": args.path,
                    "version": bundle.get("version"),
                    "sha256": compute_sha256(args.path),
                    "feature_count": len(bundle.get("feature_columns", [])),
                },
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
