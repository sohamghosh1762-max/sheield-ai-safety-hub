#!/usr/bin/env python3
"""CLI script to inspect current XGBoost model evaluation status and metrics."""

import json
import sys
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from safety_intelligence.model_registry import get_model_status  # noqa: E402


def main() -> int:
    status = get_model_status()
    print(json.dumps(status.to_dict(), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
