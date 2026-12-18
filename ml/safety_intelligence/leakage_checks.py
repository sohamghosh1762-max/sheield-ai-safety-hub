"""Automated Data Leakage Prevention & Split Integrity Checks."""

from datetime import datetime
from typing import Any, Iterable, Sequence, Set


class DataLeakageError(ValueError):
    """Raised when train/validation/test splits violate leakage-prevention rules."""


def assert_no_split_leakage(
    train_ids: Iterable[str],
    val_ids: Iterable[str],
    test_ids: Iterable[str],
) -> None:
    """Verify zero record, incident, or group ID overlap across train/val/test splits."""
    s_train: Set[str] = set(train_ids)
    s_val: Set[str] = set(val_ids)
    s_test: Set[str] = set(test_ids)

    tv = s_train & s_val
    tt = s_train & s_test
    vt = s_val & s_test
    if tv or tt or vt:
        raise DataLeakageError(
            f"Split leakage detected: train∩val={len(tv)}, train∩test={len(tt)}, val∩test={len(vt)}"
        )


def assert_temporal_ordering(
    train_dates: Sequence[datetime],
    val_dates: Sequence[datetime],
    test_dates: Sequence[datetime],
) -> None:
    """Verify strict chronological order: max(train) <= min(val) and max(val) <= min(test)."""
    if train_dates and val_dates and max(train_dates) > min(val_dates):
        raise DataLeakageError("Temporal leakage: training split contains dates newer than validation split.")
    if val_dates and test_dates and max(val_dates) > min(test_dates):
        raise DataLeakageError("Temporal leakage: validation split contains dates newer than test split.")
    if train_dates and test_dates and max(train_dates) > min(test_dates):
        raise DataLeakageError("Temporal leakage: training split contains dates newer than test split.")


def assert_no_forbidden_post_incident_features(feature_names: Iterable[str]) -> None:
    """Reject target-derived or post-incident columns from model feature sets."""
    forbidden = {
        "risk_label",
        "target",
        "post_incident_notes",
        "resolution_notes",
        "sos_triggered_after",
        "actual_outcome",
    }
    overlap = {str(f).lower() for f in feature_names} & forbidden
    if overlap:
        raise DataLeakageError(f"Forbidden target/post-incident features detected: {sorted(overlap)}")
