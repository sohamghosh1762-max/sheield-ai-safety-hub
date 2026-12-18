"""Typed schemas for Safety Intelligence ML training, validation, and inference."""

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class DatasetValidationReport:
    valid: bool
    total_rows: int
    valid_rows: int
    duplicate_rows: int
    rejected_rows: int
    missing_values: Dict[str, int]
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class SegmentFeatureVector:
    segment_index: int
    length_km: float
    features: Dict[str, float]
    matched_incident_ids: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class ModelStatus:
    model_available: bool
    status: str  # AWAITING_DATASET | TRAINED | VALIDATED | PRODUCTION_APPROVED
    model_version: Optional[str]
    last_trained_at: Optional[str]
    supported_feature_schema: str
    feature_columns: List[str]
    metrics: Optional[Dict[str, Any]] = None
    message: str = (
        "Machine-learning predictions are currently unavailable. "
        "Route information is based on available incident records and contextual indicators."
    )

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class RoutePredictionResult:
    model_available: bool
    status: str
    risk_category: Optional[str]
    model_risk_score: Optional[float]
    contributing_features: List[Dict[str, Any]]
    data_coverage: str
    model_version: Optional[str]
    prediction_timestamp: str
    confidence: Optional[float] = None
    message: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)
