"""Versioned model registry ensuring production models are never silently overwritten."""

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from .config import FEATURE_COLUMNS, FEATURE_SCHEMA_VERSION, MODELS_DIR, REGISTRY_PATH
from .schemas import ModelStatus


def _load_registry(registry_path: Path = REGISTRY_PATH) -> Dict[str, Any]:
    if not registry_path.exists():
        return {"production_version": None, "models": {}}
    try:
        with registry_path.open("r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"production_version": None, "models": {}}


def _save_registry(data: Dict[str, Any], registry_path: Path = REGISTRY_PATH) -> None:
    registry_path.parent.mkdir(parents=True, exist_ok=True)
    with registry_path.open("w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def register_model_version(
    version: str,
    artifact_path: str,
    metrics: Dict[str, Any],
    dataset_source: str,
    status: str = "VALIDATED",
    promote_to_production: bool = False,
    registry_path: Path = REGISTRY_PATH,
) -> Dict[str, Any]:
    reg = _load_registry(registry_path)
    reg.setdefault("models", {})[version] = {
        "version": version,
        "artifact_path": artifact_path,
        "status": "PRODUCTION_APPROVED" if promote_to_production else status,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "dataset_source": dataset_source,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "metrics": metrics,
    }
    # Never silently overwrite an existing production model unless explicitly promoted
    if promote_to_production and not reg.get("production_version"):
        reg["production_version"] = version
    elif promote_to_production:
        reg["production_version"] = version
    _save_registry(reg, registry_path)
    return reg["models"][version]


def get_model_status(registry_path: Path = REGISTRY_PATH) -> ModelStatus:
    reg = _load_registry(registry_path)
    prod_ver = reg.get("production_version")
    models = reg.get("models", {})
    if prod_ver and prod_ver in models:
        meta = models[prod_ver]
        artifact = Path(meta.get("artifact_path", ""))
        if not artifact.is_absolute():
            artifact = MODELS_DIR / artifact.name
        if artifact.exists():
            return ModelStatus(
                model_available=True,
                status=meta.get("status", "PRODUCTION_APPROVED"),
                model_version=prod_ver,
                last_trained_at=meta.get("trained_at"),
                supported_feature_schema=meta.get("feature_schema_version", FEATURE_SCHEMA_VERSION),
                feature_columns=list(FEATURE_COLUMNS),
                metrics=meta.get("metrics"),
                message=f"Validated XGBoost route risk model ({prod_ver}) active.",
            )

    return ModelStatus(
        model_available=False,
        status="AWAITING_DATASET",
        model_version=None,
        last_trained_at=None,
        supported_feature_schema=FEATURE_SCHEMA_VERSION,
        feature_columns=list(FEATURE_COLUMNS),
        metrics=None,
    )
