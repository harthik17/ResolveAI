"""
ResolveAI Phase 4 — Proactive Incident & Anomaly Detector.
Uses DBSCAN complaint embedding clustering and Isolation Forest rolling-baseline anomaly scoring.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List

import numpy as np
from sklearn.cluster import DBSCAN
from sklearn.ensemble import IsolationForest
from sklearn.feature_extraction.text import TfidfVectorizer


@dataclass
class DetectedCluster:
    cluster_id: int
    size: int
    sample_texts: List[str]
    anomaly_score: float
    severity: str


def _classify_severity(current_count: int, baseline_count: float, anomaly_score: float) -> str:
    ratio = current_count / max(baseline_count, 1.0)
    if ratio >= 3.0 or anomaly_score >= 0.8:
        return "critical"
    if ratio >= 2.0 or anomaly_score >= 0.6:
        return "high"
    if ratio >= 1.3 or anomaly_score >= 0.35:
        return "medium"
    return "low"


def cluster_and_detect_anomalies(
    complaints: List[str],
    hourly_counts: List[int],
    eps: float = 0.55,
    min_samples: int = 2,
) -> List[DetectedCluster]:
    if len(complaints) < min_samples:
        return []

    vec = TfidfVectorizer(max_features=2048, ngram_range=(1, 1), stop_words="english")
    matrix = vec.fit_transform(complaints)
    labels = DBSCAN(eps=eps, min_samples=min_samples, metric="cosine").fit_predict(matrix)

    # Fit Isolation Forest on rolling hourly volume when enough history exists
    anomaly_score = 0.45
    baseline = float(np.mean(hourly_counts[:-1])) if len(hourly_counts) > 1 else 1.0
    current = float(hourly_counts[-1]) if hourly_counts else float(len(complaints))

    if len(hourly_counts) >= 6:
        arr = np.array(hourly_counts, dtype=float).reshape(-1, 1)
        iso = IsolationForest(contamination=0.15, random_state=42)
        iso.fit(arr)
        raw_score = -float(iso.decision_function([[current]])[0])
        anomaly_score = max(0.0, min(1.0, (raw_score + 0.5)))

    clusters: List[DetectedCluster] = []
    for cid in sorted(set(labels)):
        if cid == -1:
            continue
        idxs = [i for i, lbl in enumerate(labels) if lbl == cid]
        texts = [complaints[i] for i in idxs]
        sev = _classify_severity(len(texts), baseline, anomaly_score)
        clusters.append(
            DetectedCluster(
                cluster_id=int(cid),
                size=len(texts),
                sample_texts=texts[:5],
                anomaly_score=round(anomaly_score, 3),
                severity=sev,
            )
        )

    return sorted(clusters, key=lambda c: c.size, reverse=True)
