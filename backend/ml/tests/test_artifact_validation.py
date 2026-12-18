import http.server
import sys
import tempfile
import threading
import unittest
from pathlib import Path

import joblib
from sklearn.dummy import DummyClassifier

BACKEND_ML_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_ML_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_ML_DIR))

import predict  # noqa: E402
from artifact_manager import (  # noqa: E402
    acquire_model_artifact,
    compute_sha256,
    validate_model_artifact,
)
from dataset_loader import FEATURE_COLUMNS  # noqa: E402


def _create_test_bundle(path: Path, version: str = "v1.0.0-rf-ensemble", features=None) -> str:
    clf = DummyClassifier(strategy="constant", constant="Moderate")
    import numpy as np

    X = np.zeros((4, len(FEATURE_COLUMNS)))
    y = np.array(["Low", "Moderate", "High", "Critical"])
    clf.fit(X, y)
    bundle = {
        "model": clf,
        "feature_columns": list(features if features is not None else FEATURE_COLUMNS),
        "version": version,
    }
    joblib.dump(bundle, path)
    return compute_sha256(path)


class TestArtifactValidation(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self.tmp.name)

    def tearDown(self) -> None:
        predict._model_cache = None
        self.tmp.cleanup()

    def test_01_missing_model_artifact_raises_without_retraining(self) -> None:
        missing = self.tmp_dir / "missing.joblib"
        with self.assertRaises(FileNotFoundError) as ctx:
            validate_model_artifact(missing)
        self.assertIn("Automated background retraining during inference is disabled", str(ctx.exception))
        self.assertFalse(missing.exists())
        self.assertNotIn("train", sys.modules)

    def test_02_corrupted_and_empty_artifact_rejected(self) -> None:
        empty = self.tmp_dir / "empty.joblib"
        empty.write_bytes(b"")
        with self.assertRaises(ValueError):
            validate_model_artifact(empty, verify_checksum=False)

        corrupted = self.tmp_dir / "corrupted.joblib"
        corrupted.write_bytes(b"not-a-valid-joblib-pickle-stream")
        with self.assertRaises(ValueError):
            validate_model_artifact(corrupted, verify_checksum=False)

    def test_03_invalid_checksum_rejected(self) -> None:
        valid_path = self.tmp_dir / "model.joblib"
        _create_test_bundle(valid_path)
        reg = {"model_version": "v1.0.0-rf-ensemble", "artifact_sha256": "0" * 64}
        with self.assertRaises(ValueError) as ctx:
            validate_model_artifact(valid_path, registry_entry=reg)
        self.assertIn("SHA-256 mismatch", str(ctx.exception))

    def test_04_incompatible_version_and_feature_schema_rejected(self) -> None:
        bad_ver = self.tmp_dir / "bad_ver.joblib"
        sha = _create_test_bundle(bad_ver, version="v0.1.0-old")
        with self.assertRaises(ValueError):
            validate_model_artifact(
                bad_ver,
                registry_entry={"model_version": "v1.0.0-rf-ensemble", "artifact_sha256": sha},
            )

        bad_feat = self.tmp_dir / "bad_feat.joblib"
        sha2 = _create_test_bundle(bad_feat, features=["only_one_col"])
        with self.assertRaises(ValueError):
            validate_model_artifact(
                bad_feat,
                registry_entry={"model_version": "v1.0.0-rf-ensemble", "artifact_sha256": sha2},
            )

    def test_05_valid_artifact_loads_and_predicts(self) -> None:
        test_model = self.tmp_dir / "valid.joblib"
        sha = _create_test_bundle(test_model)
        bundle = validate_model_artifact(
            test_model,
            registry_entry={"model_version": "v1.0.0-rf-ensemble", "artifact_sha256": sha},
        )
        self.assertEqual(bundle["version"], "v1.0.0-rf-ensemble")

        orig_path = predict.MODEL_ARTIFACT_PATH
        try:
            predict.MODEL_ARTIFACT_PATH = str(test_model)
            predict._model_cache = bundle
            res = predict.predict_risk({"hour_of_day": 22, "is_night": 1, "lighting_score": 40})
            self.assertIn("predicted_risk_level", res)
            self.assertIn("numerical_risk_score", res)
            self.assertEqual(res["model_version"], "v1.0.0-rf-ensemble")
        finally:
            predict.MODEL_ARTIFACT_PATH = orig_path
            predict._model_cache = None

    def test_06_predict_risk_fails_cleanly_when_model_missing(self) -> None:
        orig_path = predict.MODEL_ARTIFACT_PATH
        try:
            predict.MODEL_ARTIFACT_PATH = str(self.tmp_dir / "absent.joblib")
            predict._model_cache = None
            with self.assertRaises(FileNotFoundError):
                predict.predict_risk({"hour_of_day": 12})
        finally:
            predict.MODEL_ARTIFACT_PATH = orig_path
            predict._model_cache = None

    def test_07_acquire_model_artifact_handles_unavailable_and_download_failure(self) -> None:
        target = self.tmp_dir / "dl.joblib"
        res_unavail = acquire_model_artifact(target, download_url="")
        self.assertEqual(res_unavail["status"], "MODEL_ARTIFACT_UNAVAILABLE")
        self.assertFalse(target.exists())

        # Start local HTTP server returning 404 to test download failure
        class Handler404(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(404)
                self.end_headers()

            def log_message(self, format, *args):
                return

        srv = http.server.HTTPServer(("127.0.0.1", 0), Handler404)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with self.assertRaises(RuntimeError):
                acquire_model_artifact(target, download_url=f"http://127.0.0.1:{port}/model.joblib")
            self.assertFalse(target.exists())
        finally:
            srv.shutdown()
            srv.server_close()

    def test_08_invalid_prediction_input_cli_and_programmatic(self) -> None:
        import subprocess

        proc = subprocess.run(
            [sys.executable, str(BACKEND_ML_DIR / "predict.py"), "{invalid-json"],
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("Invalid JSON input", proc.stderr)

    def test_09_module_import_does_not_execute_prediction(self) -> None:
        import importlib

        predict._model_cache = None
        reloaded = importlib.reload(predict)
        self.assertIsNone(reloaded._model_cache)


if __name__ == "__main__":
    unittest.main()
