"""Model evaluation metrics: Accuracy, Precision, Recall, F1, Confusion Matrix, AUC, Brier."""

from typing import Any, Dict, Sequence

import numpy as np
from sklearn.metrics import (
    accuracy_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)


def evaluate_classification_predictions(
    y_true: Sequence[int],
    y_pred: Sequence[int],
    y_proba: np.ndarray,
) -> Dict[str, Any]:
    y_true_arr = np.asarray(y_true, dtype=int)
    y_pred_arr = np.asarray(y_pred, dtype=int)

    metrics: Dict[str, Any] = {
        "sample_count": int(len(y_true_arr)),
        "accuracy": float(accuracy_score(y_true_arr, y_pred_arr)),
        "precision_macro": float(precision_score(y_true_arr, y_pred_arr, average="macro", zero_division=0)),
        "recall_macro": float(recall_score(y_true_arr, y_pred_arr, average="macro", zero_division=0)),
        "f1_macro": float(f1_score(y_true_arr, y_pred_arr, average="macro", zero_division=0)),
        "confusion_matrix": confusion_matrix(y_true_arr, y_pred_arr, labels=[0, 1, 2]).tolist(),
    }

    unique_classes = np.unique(y_true_arr)
    if len(unique_classes) == 3 and y_proba.shape[1] == 3:
        try:
            metrics["roc_auc_ovr"] = float(roc_auc_score(y_true_arr, y_proba, multi_class="ovr"))
        except Exception:
            metrics["roc_auc_ovr"] = None
    else:
        metrics["roc_auc_ovr"] = None

    # Multiclass Brier calibration score
    if y_proba.shape[1] == 3:
        one_hot = np.eye(3)[y_true_arr]
        brier_per_class = [
            float(brier_score_loss(one_hot[:, c], y_proba[:, c]))
            for c in range(3)
        ]
        metrics["brier_score_mean"] = float(np.mean(brier_per_class))
    else:
        metrics["brier_score_mean"] = None

    return metrics
