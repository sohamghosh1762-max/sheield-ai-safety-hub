"""XGBoost training pipeline with temporal splitting, evaluation, and artifact persistence."""

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
from xgboost import XGBClassifier

from .config import (
    FEATURE_COLUMNS,
    MIN_TRAINING_SAMPLES,
    MODELS_DIR,
    RISK_LABEL_TO_INT,
    XGBOOST_DEFAULT_PARAMS,
)
from .model_evaluator import evaluate_classification_predictions
from .model_registry import register_model_version


def train_xgboost_route_model(
    feature_rows: List[Dict[str, Any]],
    labels: List[str],
    dataset_source: str,
    version: Optional[str] = None,
    models_dir: Path = MODELS_DIR,
    registry_path: Optional[Path] = None,
    promote_to_production: bool = False,
    min_samples: int = MIN_TRAINING_SAMPLES,
) -> Dict[str, Any]:
    """
    Train an XGBoost multi-class route segment risk classifier using chronological split
    (preserving temporal order to prevent future-to-past data leakage).
    """
    if len(feature_rows) < min_samples:
        raise ValueError(
            f"Insufficient labelled training samples ({len(feature_rows)} < {min_samples}). "
            "Supply a larger verified dataset before training."
        )

    X = np.array([[float(r.get(col, 0.0)) for col in FEATURE_COLUMNS] for r in feature_rows], dtype=np.float32)
    y = np.array([RISK_LABEL_TO_INT[str(lbl).upper()] for lbl in labels], dtype=int)

    n = len(X)
    train_end = max(1, int(n * 0.7))
    val_end = max(train_end + 1, int(n * 0.85))
    if val_end >= n:
        val_end = n - 1

    X_train, y_train = X[:train_end], y[:train_end]
    X_val, y_val = X[train_end:val_end], y[train_end:val_end]
    X_test, y_test = X[val_end:], y[val_end:]

    model = XGBClassifier(**XGBOOST_DEFAULT_PARAMS)
    if len(X_val) > 0 and len(np.unique(y_train)) == len(np.unique(y)):
        model.fit(X_train, y_train, eval_set=[(X_val, y_val)], verbose=False)
    else:
        model.fit(X_train, y_train, verbose=False)

    eval_X = X_test if len(X_test) > 0 else X_val
    eval_y = y_test if len(y_test) > 0 else y_val
    y_pred = model.predict(eval_X)
    y_proba = model.predict_proba(eval_X)
    metrics = evaluate_classification_predictions(eval_y, y_pred, y_proba)

    model_version = version or f"xgb-route-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
    models_dir.mkdir(parents=True, exist_ok=True)
    artifact_file = models_dir / f"{model_version}.joblib"
    joblib.dump(
        {
            "model": model,
            "feature_columns": list(FEATURE_COLUMNS),
            "version": model_version,
        },
        artifact_file,
    )

    reg_kwargs: Dict[str, Any] = {
        "version": model_version,
        "artifact_path": str(artifact_file),
        "metrics": metrics,
        "dataset_source": dataset_source,
        "status": "VALIDATED",
        "promote_to_production": promote_to_production,
    }
    if registry_path is not None:
        reg_kwargs["registry_path"] = registry_path

    entry = register_model_version(**reg_kwargs)
    return {
        "model_version": model_version,
        "artifact_path": str(artifact_file),
        "metrics": metrics,
        "registry_entry": entry,
    }
