"""
Utility for exporting and verifying trained ResolveAI Phase 2 model artifacts.
Produces `metadata.json` read by both Node/Express (`server/routes-ai.ts`) and
FastAPI (`backend/ml/inference_service.py`).
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List


def write_artifact_metadata(
    artifact_dir: str,
    task_type: str,
    version: str,
    framework: str,
    classes: List[str],
    measured_metrics: Dict[str, Any],
    notes: str = "",
) -> str:
    os.makedirs(artifact_dir, exist_ok=True)
    payload = {
        "taskType": task_type,
        "version": version,
        "framework": framework,
        "classes": classes,
        "measuredMetrics": measured_metrics,
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "notes": notes,
    }
    meta_path = os.path.join(artifact_dir, "metadata.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    return meta_path


if __name__ == "__main__":
    root = os.path.join(os.path.dirname(__file__), "artifacts")
    print(f"Checking artifacts in {root} ...")
    if not os.path.exists(root):
        print("No trained artifacts directory yet — run the Google Colab notebooks in notebooks/.")
    else:
        for entry in sorted(os.listdir(root)):
            meta = os.path.join(root, entry, "metadata.json")
            print(f"  {entry}: {'READY' if os.path.exists(meta) else 'MISSING metadata.json'}")
