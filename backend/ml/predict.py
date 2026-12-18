"""
SHEield AI - Machine Learning Inference Bridge
Loads trained model artifact and produces explainable safety risk predictions.
Supports JSON CLI inputs and programmatic invocation from Node.js server functions.
"""

import os
import sys
import json
import logging
import warnings

# Suppress serialization/version warnings on stdout
warnings.filterwarnings("ignore")

import joblib
import numpy as np
import pandas as pd
from datetime import datetime, timezone
from typing import Dict, Any

from config import get_ml_config
from dataset_loader import FEATURE_COLUMNS, BASE_DIR
from artifact_manager import validate_model_artifact

_ML_CONFIG = get_ml_config()
MODEL_DIR = str(_ML_CONFIG.models_dir)
MODEL_ARTIFACT_PATH = str(_ML_CONFIG.risk_model_path)

_model_cache = None


def load_model():
    global _model_cache
    if _model_cache is not None:
        return _model_cache

    _model_cache = validate_model_artifact(MODEL_ARTIFACT_PATH)
    return _model_cache


DEFAULT_FEATURE_VALUES: Dict[str, float] = {
    "crime_rate_benchmark": 86.5,
    "crimes_against_women_rate": 45.0,
    "hour_of_day": 12.0,
    "is_night": 0.0,
    "weather_severity": 0.0,
    "visibility_km": 8.0,
    "precipitation_prob": 0.0,
    "traffic_congestion_level": 0.3,
    "lighting_score": 75.0,
    "crowd_density_score": 50.0,
    "nearby_active_hazards": 0.0,
    "nearby_critical_incidents": 0.0,
    "safe_havens_proximity_km": 2.0,
    "transport_hubs_proximity_km": 2.0,
}


def predict_risk(inputs: Dict[str, Any]) -> Dict[str, Any]:
    """
    Takes a dictionary of contextual safety features and returns
    calibrated risk prediction, confidence estimate, top contributing factors,
    and explainable rationale.
    """
    bundle = load_model()
    model = bundle["model"]
    feature_cols = bundle["feature_columns"]
    version = bundle.get("version", "v1.0.0-rf-ensemble")

    # Normalize inputs consistently for both ML vector and rule/explanation layer
    normalized: Dict[str, float] = {}
    for col in feature_cols:
        default_val = DEFAULT_FEATURE_VALUES.get(col, 0.0)
        raw_val = inputs.get(col)
        if raw_val is None:
            normalized[col] = default_val
        else:
            try:
                normalized[col] = float(raw_val)
            except (ValueError, TypeError):
                normalized[col] = default_val

    # Derive is_night from hour_of_day if is_night was not explicitly provided
    if "is_night" not in inputs or inputs.get("is_night") is None:
        hr = normalized.get("hour_of_day", 12.0)
        normalized["is_night"] = 1.0 if (hr >= 22.0 or hr < 5.0) else 0.0

    feature_vector = [normalized[col] for col in feature_cols]
    X = pd.DataFrame([feature_vector], columns=feature_cols)

    # Model inference (apply calibrated Critical threshold if persisted in bundle)
    probabilities = model.predict_proba(X)[0]
    classes = list(model.classes_)
    class_prob_map = {cls: float(prob) for cls, prob in zip(classes, probabilities)}

    decision_thresholds = bundle.get("decision_thresholds") or {}
    crit_thresh = decision_thresholds.get("Critical")
    if crit_thresh is not None and class_prob_map.get("Critical", 0.0) >= float(crit_thresh):
        predicted_class = "Critical"
        confidence = float(class_prob_map.get("Critical", max(probabilities)))
    else:
        predicted_class = str(model.predict(X)[0])
        confidence = float(max(probabilities))

    # Derive calibrated continuous numerical risk score (0-100)
    class_weights = {"Low": 20.0, "Moderate": 45.0, "High": 70.0, "Critical": 92.0}
    continuous_score = sum(class_prob_map.get(cls, 0.0) * weight for cls, weight in class_weights.items())

    # Modulate score based on severe indicators using the exact same normalized features
    if normalized.get("nearby_critical_incidents", 0.0) > 0:
        continuous_score = max(continuous_score, 78.0)
    if normalized.get("is_night", 0.0) == 1.0 and normalized.get("lighting_score", 75.0) < 40.0:
        continuous_score = max(continuous_score, 62.0)

    numerical_risk_score = int(round(np.clip(continuous_score, 5, 98)))

    # Feature Contribution Analysis
    rf = bundle.get("rf_estimator")
    contributing_factors = []
    if rf is not None and hasattr(rf, "feature_importances_"):
        importances = rf.feature_importances_
        factor_tuples = []
        for col, imp, val in zip(feature_cols, importances, feature_vector):
            if col == "lighting_score":
                impact = "elevated_risk" if val < 50 else "protective"
            elif col == "crime_rate_benchmark":
                impact = "elevated_risk" if val > 400 else "protective"
            elif col == "is_night":
                impact = "elevated_risk" if val == 1 else "neutral"
            elif col == "nearby_critical_incidents":
                impact = "severe_risk" if val > 0 else "neutral"
            elif col == "nearby_active_hazards":
                impact = "elevated_risk" if val > 0 else "protective"
            elif col == "weather_severity":
                impact = "elevated_risk" if val >= 0.5 else "neutral"
            else:
                impact = "neutral"

            factor_tuples.append({
                "factor": col,
                "importance": round(float(imp), 4),
                "observed_value": val,
                "impact": impact
            })

        contributing_factors = sorted(factor_tuples, key=lambda x: x["importance"], reverse=True)[:4]

    # Generate explainable summary from the same normalized feature dictionary
    reasons = []
    if normalized.get("is_night", 0.0) == 1.0:
        reasons.append("Late-night travel window active")
    if normalized.get("lighting_score", 75.0) < 50.0:
        reasons.append(f"Sub-optimal corridor illumination ({int(round(normalized['lighting_score']))}/100)")
    if normalized.get("nearby_critical_incidents", 0.0) > 0:
        reasons.append(f"{int(normalized['nearby_critical_incidents'])} high-priority emergency alert(s) in sector")
    if normalized.get("nearby_active_hazards", 0.0) > 0:
        reasons.append(f"{int(normalized['nearby_active_hazards'])} community hazard report(s) nearby")
    if normalized.get("crime_rate_benchmark", 0.0) > 400:
        reasons.append(f"Regional NCRB crime baseline rate ({normalized['crime_rate_benchmark']}/lakh)")
    if normalized.get("weather_severity", 0.0) >= 0.5:
        reasons.append("Adverse weather precipitation observed")

    if not reasons:
        explainable_summary = "All observed environmental and historical safety metrics are within optimal baselines."
    else:
        explainable_summary = f"Assessed as {predicted_class} risk due to: " + "; ".join(reasons) + "."

    return {
        "predicted_risk_level": predicted_class,
        "numerical_risk_score": numerical_risk_score,
        "safety_score": 100 - numerical_risk_score,  # Inverse safety score for UI gauge compatibility
        "confidence": round(confidence, 3),
        "class_probabilities": {k: round(v, 3) for k, v in class_prob_map.items()},
        "contributing_factors": contributing_factors,
        "explainable_summary": explainable_summary,
        "model_version": version,
        "prediction_timestamp": datetime.now(timezone.utc).isoformat(),
        "is_genuine_ml": True
    }


if __name__ == "__main__":
    input_json = {}
    if len(sys.argv) > 1:
        try:
            input_json = json.loads(sys.argv[1])
            if not isinstance(input_json, dict):
                raise ValueError("Input JSON must be an object.")
        except Exception as exc:
            print(json.dumps({"error": f"Invalid JSON input: {exc}"}), file=sys.stderr)
            sys.exit(1)
    else:
        # Default test scenario (Kolkata night commute with 1 hazard)
        input_json = {
            "crime_rate_benchmark": 86.5,
            "crimes_against_women_rate": 39.6,
            "hour_of_day": 23,
            "is_night": 1,
            "weather_severity": 0.2,
            "visibility_km": 8.0,
            "precipitation_prob": 15.0,
            "traffic_congestion_level": 0.4,
            "lighting_score": 60.0,
            "crowd_density_score": 30.0,
            "nearby_active_hazards": 1,
            "nearby_critical_incidents": 0,
            "safe_havens_proximity_km": 1.2,
            "transport_hubs_proximity_km": 0.8
        }

    res = predict_risk(input_json)
    print(json.dumps(res, indent=2))
