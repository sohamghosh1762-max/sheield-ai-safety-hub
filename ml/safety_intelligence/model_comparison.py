"""Fair 4-Model Comparison (LogReg, RandomForest, GradientBoosting, XGBoost) & Production Gate."""

from typing import Any, Dict, List, Optional, Sequence

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

from .config import FEATURE_COLUMNS, RISK_LABEL_TO_INT, XGBOOST_DEFAULT_PARAMS
from .leakage_checks import (
    assert_no_forbidden_post_incident_features,
    assert_no_split_leakage,
)
from .model_evaluator import evaluate_classification_predictions

MIN_PRODUCTION_SAMPLES = 100
MIN_PRODUCTION_MACRO_F1 = 0.65


def evaluate_production_gate(
    sample_count: int,
    metrics: Dict[str, Any],
    leakage_passed: bool,
    human_approved: bool = False,
) -> Dict[str, Any]:
    """Enforce Phase 13 production deployment gate criteria."""
    checks = {
        "sufficient_labelled_samples": sample_count >= MIN_PRODUCTION_SAMPLES,
        "no_data_leakage": leakage_passed,
        "acceptable_macro_f1": float(metrics.get("f1_macro", 0.0)) >= MIN_PRODUCTION_MACRO_F1,
        "human_review_approved": human_approved,
    }
    return {
        "production_approved": all(checks.values()),
        "checks": checks,
        "required_min_samples": MIN_PRODUCTION_SAMPLES,
        "required_min_macro_f1": MIN_PRODUCTION_MACRO_F1,
    }


def compare_route_models(
    feature_rows: List[Dict[str, Any]],
    labels: List[str],
    group_ids: Optional[Sequence[str]] = None,
    human_approved: bool = False,
) -> Dict[str, Any]:
    """
    Train and compare LogisticRegression, RandomForest, GradientBoosting, and XGBoost
    on identical leakage-free splits with training-only preprocessing pipelines.
    """
    assert_no_forbidden_post_incident_features(FEATURE_COLUMNS)

    n = len(feature_rows)
    if n < 15:
        raise ValueError(f"At least 15 samples required for model comparison (got {n}).")

    X = np.array([[float(r.get(col, 0.0)) for col in FEATURE_COLUMNS] for r in feature_rows], dtype=np.float32)
    y = np.array([RISK_LABEL_TO_INT[str(lbl).upper()] for lbl in labels], dtype=int)
    ids = [str(g) for g in group_ids] if group_ids is not None else [f"row-{i}" for i in range(n)]

    train_end = max(1, int(n * 0.7))
    val_end = max(train_end + 1, int(n * 0.85))
    if val_end >= n:
        val_end = n - 1

    assert_no_split_leakage(ids[:train_end], ids[train_end:val_end], ids[val_end:])

    X_train, y_train = X[:train_end], y[:train_end]
    X_test, y_test = X[val_end:], y[val_end:]

    candidates = {
        "LogisticRegression": Pipeline(
            [
                ("imputer", SimpleImputer(strategy="median")),
                ("scaler", StandardScaler()),
                ("clf", LogisticRegression(max_iter=1000, class_weight="balanced", random_state=42)),
            ]
        ),
        "RandomForest": Pipeline(
            [
                ("imputer", SimpleImputer(strategy="median")),
                ("clf", RandomForestClassifier(n_estimators=150, class_weight="balanced", random_state=42)),
            ]
        ),
        "GradientBoosting": Pipeline(
            [
                ("imputer", SimpleImputer(strategy="median")),
                ("clf", GradientBoostingClassifier(n_estimators=120, random_state=42)),
            ]
        ),
        "XGBoost": Pipeline(
            [
                ("imputer", SimpleImputer(strategy="median")),
                ("clf", XGBClassifier(**XGBOOST_DEFAULT_PARAMS)),
            ]
        ),
    }

    results: Dict[str, Any] = {}
    for name, pipe in candidates.items():
        pipe.fit(X_train, y_train)
        y_pred = pipe.predict(X_test)
        y_proba = pipe.predict_proba(X_test)
        metrics = evaluate_classification_predictions(y_test, y_pred, y_proba)
        gate = evaluate_production_gate(
            sample_count=n,
            metrics=metrics,
            leakage_passed=True,
            human_approved=human_approved,
        )
        results[name] = {
            "metrics": metrics,
            "production_gate": gate,
        }

    return {
        "sample_count": n,
        "split_counts": {"train": train_end, "val": val_end - train_end, "test": n - val_end},
        "leakage_checks_passed": True,
        "models": results,
    }
