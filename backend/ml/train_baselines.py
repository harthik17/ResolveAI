"""
ResolveAI Phase 2 — Baseline Training & Genuine Metric Evaluation Script.

Trains lightweight TF-IDF + Logistic Regression / Random Forest / XGBoost baselines
on either a downloaded public CSV or the clearly labelled synthetic test CSV,
and writes ONLY genuinely measured metrics to JSON for inspection or import.
"""
from __future__ import annotations

import argparse
import json
import os
import time
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder

from preprocessing import clean_support_dataframe, grouped_split_70_15_15


def eval_multiclass(name: str, clf: Pipeline, X_test: pd.Series, y_test: np.ndarray) -> Dict[str, Any]:
    t0 = time.perf_counter()
    preds = clf.predict(X_test)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    per_sample_ms = elapsed_ms / max(1, len(X_test))

    metrics: Dict[str, Any] = {
        "model_kind": name,
        "accuracy": round(float(accuracy_score(y_test, preds)), 4),
        "precision_macro": round(float(precision_score(y_test, preds, average="macro", zero_division=0)), 4),
        "recall_macro": round(float(recall_score(y_test, preds, average="macro", zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_test, preds, average="macro", zero_division=0)), 4),
        "latency_ms_per_sample": round(float(per_sample_ms), 4),
    }

    if hasattr(clf, "predict_proba"):
        proba = clf.predict_proba(X_test)
        if proba.shape[1] == 2:
            metrics["roc_auc"] = round(float(roc_auc_score(y_test, proba[:, 1])), 4)
            metrics["brier_score"] = round(float(brier_score_loss(y_test, proba[:, 1])), 4)
        else:
            try:
                metrics["roc_auc_ovr"] = round(float(roc_auc_score(y_test, proba, multi_class="ovr")), 4)
            except ValueError:
                pass
    return metrics


def main() -> None:
    parser = argparse.ArgumentParser(description="Train TF-IDF baselines for ResolveAI Phase 2.")
    parser.add_argument("--data", required=True, help="Path to CSV dataset.")
    parser.add_argument("--target", default="category", choices=["category", "emotion", "priority", "resolved_outcome", "is_satisfied"])
    parser.add_argument("--out-dir", default="models/artifacts/baselines")
    args = parser.parse_args()

    raw_df = pd.read_csv(args.data)
    is_synthetic = bool(raw_df["is_synthetic"].any()) if "is_synthetic" in raw_df.columns else False
    df = clean_support_dataframe(raw_df, text_col="text")
    train_df, val_df, test_df = grouped_split_70_15_15(df, group_col="conversation_id")

    le = LabelEncoder()
    y_train = le.fit_transform(train_df[args.target].astype(str))
    y_test = le.transform(test_df[args.target].astype(str))

    os.makedirs(args.out_dir, exist_ok=True)
    candidates = {
        "baseline_logreg": Pipeline([
            ("tfidf", TfidfVectorizer(max_features=8000, ngram_range=(1, 2))),
            ("clf", LogisticRegression(max_iter=500, class_weight="balanced")),
        ]),
        "baseline_rf": Pipeline([
            ("tfidf", TfidfVectorizer(max_features=5000)),
            ("clf", RandomForestClassifier(n_estimators=150, random_state=42, n_jobs=-1)),
        ]),
    }

    try:
        from xgboost import XGBClassifier
        candidates["baseline_xgboost_tfidf"] = Pipeline([
            ("tfidf", TfidfVectorizer(max_features=6000)),
            ("clf", XGBClassifier(n_estimators=120, max_depth=5, learning_rate=0.1, eval_metric="mlogloss" if len(le.classes_) > 2 else "logloss")),
        ])
    except ImportError:
        pass

    results = []
    for name, pipe in candidates.items():
        pipe.fit(train_df["combined_text"], y_train)
        res = eval_multiclass(name, pipe, test_df["combined_text"], y_test)
        res["target"] = args.target
        res["split_counts"] = {"train": len(train_df), "val": len(val_df), "test": len(test_df)}
        res["is_synthetic_data"] = is_synthetic
        results.append(res)
        joblib.dump(pipe, os.path.join(args.out_dir, f"{args.target}_{name}.joblib"))

    report_path = os.path.join(args.out_dir, f"{args.target}_baseline_metrics.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump({"results": results, "classes": list(le.classes_), "is_synthetic_data": is_synthetic}, f, indent=2)

    print(f"Saved measured baseline metrics to {report_path}")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
