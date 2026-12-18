# SHEield AI - Machine Learning Models & Artifact Distribution

## 1. News Relevance & Incident Classifier

- **Model Architecture**: Multilingual Rule-Based Heuristic Classifier (en, hi, bn) with uncalibrated heuristic scoring (0 - 1).
- **Current Version**: `v1.1.0-multilingual-rules`
- **Abstention Policy**: Requires score $\ge 0.58$ and at least one detected incident category. Truncated texts (<40 chars) automatically trigger `INSUFFICIENT_INFO`.
- **Training Pipeline**: `backend/ml/news_classifier/train_classifier.py` provides group-aware splitting by `incidentEntityId` and train-only vectorizer fitting.
- **Production ML Transition**: When at least 50 administrator-reviewed incidents are verified, scikit-learn Logistic Regression with Platt Sigmoid Calibration can be generated.

## 2. Safety Risk Assessment Model

- **Artifact**: `backend/ml/models/safety_risk_model.joblib`
- **Inference Script**: `backend/ml/predict.py`
- **Fallback**: Calibrated statistical regression fallback (`src/lib/ml-service.server.ts`) operates autonomously when Python runtime is unavailable in edge or minimal container environments.
- **Model Distribution Strategy**:
  - Small tabular and linear model weights ($<20$ MB) can be distributed with build releases or pulled from Cloud Storage / S3 at deployment startup.
  - Large binary weights ($>50$ MB) must be loaded from external object storage (`gs://sheield-ai-models/`) rather than committed to source control.

---

## Modular XGBoost Route Risk Architecture (`ml/safety_intelligence/`)

SHEield AI includes a dedicated Python XGBoost package for route-segment safety analysis (`ml/safety_intelligence/`):

- **Modules**: `config.py`, `schemas.py`, `data_loader.py` (CSV/JSON), `data_validator.py` (deduplication, coordinate bounds, missing-value reports), `preprocessing.py`, `feature_engineering.py` (14 leak-free segment features under schema `v1.0.0`), `route_analyzer.py`, `model_registry.py`, `model_trainer.py`, `model_evaluator.py`, `predictor.py`.
- **CLI Entrypoints (`ml/scripts/`)**: `train_model.py`, `evaluate_model.py`, `predict_route.py` (`--status` and stdin JSON route inference).
- **Honest Dataset Governance**: Until a verified, labelled safety dataset is imported and trained, `getXgboostModelStatus` returns `model_available: false` (`status: "AWAITING_DATASET"`) and displays `"ML model is awaiting the verified safety dataset. Current route information is based on available incident records and contextual data."` without fabricating risk scores or crime metrics.
- **Database Models (`prisma/schema.prisma`)**: `DatasetImport`, `SafetyIncident`, `RouteAnalysis`, and `SafetyNotification` support admin-approved dataset ingestion, geospatial incident matching, and evidence-based route alerts.
- **Optional OpenRouter Explanation Layer (`src/lib/openrouter.server.ts`)**: Explains structured route comparisons in plain language using `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` (`openrouter/free`), with automatic deterministic backend fallback when OpenRouter is unavailable.
- **Training Later**: Place a verified dataset in `ml/datasets/` and run:
  ```bash
  .venv/bin/python ml/scripts/train_model.py --dataset ml/datasets/your_verified_dataset.csv --source "Official Source" --promote
  ```
