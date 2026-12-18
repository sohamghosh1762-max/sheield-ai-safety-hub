"""Configuration and stable feature schema for SHEield AI XGBoost Safety Intelligence."""

from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
ML_ROOT_DIR = PACKAGE_DIR.parent
MODELS_DIR = ML_ROOT_DIR / "models"
DATASETS_DIR = ML_ROOT_DIR / "datasets"
REGISTRY_PATH = MODELS_DIR / "registry.json"

FEATURE_SCHEMA_VERSION = "v1.0.0"

# Stable, leak-free segment-level feature vector expected by XGBoost
FEATURE_COLUMNS = [
    "historical_crime_count",
    "women_related_crime_count",
    "violent_crime_count",
    "harassment_ratio",
    "incident_density_per_km",
    "min_incident_distance_m",
    "incident_frequency_90d",
    "hour_of_day",
    "is_night",
    "day_of_week",
    "weather_severity",
    "traffic_congestion",
    "support_facilities_count",
    "data_coverage_score",
]

RISK_LABELS = ["LOW", "MODERATE", "HIGH"]
RISK_LABEL_TO_INT = {label: idx for idx, label in enumerate(RISK_LABELS)}
INT_TO_RISK_LABEL = {idx: label for idx, label in enumerate(RISK_LABELS)}

DEFAULT_CORRIDOR_METERS = 500.0
DEFAULT_SEGMENT_LENGTH_METERS = 500.0
MIN_TRAINING_SAMPLES = 30

OFFICIAL_CRIME_CATEGORIES = {
    "CRIMES_AGAINST_WOMEN",
    "SEXUAL_OFFENCES",
    "KIDNAPPING_AND_ABDUCTION",
    "ASSAULT",
    "CRUELTY_AND_DOWRY",
    "OTHER_VIOLENT_CRIMES",
    "HARASSMENT",
    "SUSPICIOUS_ACTIVITY",
    "INFRASTRUCTURE",
    "OTHER",
}

XGBOOST_DEFAULT_PARAMS = {
    "n_estimators": 200,
    "max_depth": 5,
    "learning_rate": 0.06,
    "subsample": 0.85,
    "colsample_bytree": 0.85,
    "objective": "multi:softprob",
    "num_class": 3,
    "eval_metric": "mlogloss",
    "random_state": 42,
}
