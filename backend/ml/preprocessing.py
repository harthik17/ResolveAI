"""
ResolveAI Phase 2 — Reusable Data Preprocessing & Leak-Free Splitting Pipeline.

Includes:
- Missing value handling & duplicate removal
- PII redaction (emails, phone numbers, card-like digits)
- Text normalization & lightweight language identification
- Label encoding & balanced class weights
- Grouped 70:15:15 train/val/test split by `conversation_id` to prevent data leakage
"""
from __future__ import annotations

import re
from typing import Dict, List, Tuple
import numpy as np
import pandas as pd
from sklearn.model_selection import GroupShuffleSplit
from sklearn.utils.class_weight import compute_class_weight

EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PHONE_RE = re.compile(r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}")
CARD_RE = re.compile(r"\b(?:\d[ -]*?){13,19}\b")
WS_RE = re.compile(r"\s+")

COMPLAINT_LABELS: List[str] = [
    "Payment", "Refund", "Delivery", "Product", "Account",
    "Cancellation", "Technical", "Returns", "Security", "General inquiry", "Others",
]

EMOTION_LABELS: List[str] = [
    "happy", "angry", "frustrated", "sad", "worried", "neutral", "confused",
]

PRIORITY_LABELS: List[str] = ["P1 Critical", "P2 High", "P3 Medium", "P4 Low"]


def redact_pii(text: str) -> str:
    """Mask emails, phone numbers, and card-like digit sequences before training."""
    if not isinstance(text, str):
        return ""
    cleaned = EMAIL_RE.sub("[EMAIL]", text)
    cleaned = PHONE_RE.sub("[PHONE]", cleaned)
    cleaned = CARD_RE.sub("[CARD]", cleaned)
    return cleaned


def normalize_text(text: str) -> str:
    cleaned = redact_pii(text).strip()
    cleaned = WS_RE.sub(" ", cleaned)
    return cleaned


def detect_language_safe(text: str) -> str:
    """Uses langdetect when installed; gracefully defaults to 'en'."""
    try:
        from langdetect import detect
        if len(text.strip()) < 8:
            return "en"
        return str(detect(text))
    except Exception:
        return "en"


def clean_support_dataframe(df: pd.DataFrame, text_col: str = "text") -> pd.DataFrame:
    out = df.copy()
    if text_col not in out.columns:
        raise ValueError(f"Expected column '{text_col}' in dataframe.")

    out[text_col] = out[text_col].fillna("").astype(str).apply(normalize_text)
    if "subject" in out.columns:
        out["subject"] = out["subject"].fillna("").astype(str).apply(normalize_text)
        out["combined_text"] = (out["subject"] + " " + out[text_col]).str.strip()
    else:
        out["combined_text"] = out[text_col]

    out = out[out["combined_text"].str.len() >= 3]
    out = out.drop_duplicates(subset=["combined_text"]).reset_index(drop=True)

    # Numeric missing value handling (median fill — fit only on train inside pipelines for production)
    numeric_cols = [
        c for c in ["financial_impact_usd", "waiting_hours", "response_time_minutes", "previous_complaints", "unresolved_tickets", "message_count"]
        if c in out.columns
    ]
    for col in numeric_cols:
        out[col] = pd.to_numeric(out[col], errors="coerce")
        out[col] = out[col].fillna(out[col].median() if not out[col].isna().all() else 0.0)

    if "language" not in out.columns:
        out["language"] = out["combined_text"].apply(detect_language_safe)

    return out


def grouped_split_70_15_15(
    df: pd.DataFrame,
    group_col: str = "conversation_id",
    random_state: int = 42,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """
    Leak-free 70:15:15 split keeping all turns of the same conversation in one split.
    Falls back to index grouping if group_col is absent.
    """
    groups = df[group_col].astype(str) if group_col in df.columns else pd.Series(df.index.astype(str))
    gss_train = GroupShuffleSplit(n_splits=1, test_size=0.30, random_state=random_state)
    train_idx, temp_idx = next(gss_train.split(df, groups=groups))

    temp_df = df.iloc[temp_idx].reset_index(drop=True)
    temp_groups = groups.iloc[temp_idx].reset_index(drop=True)
    gss_val = GroupShuffleSplit(n_splits=1, test_size=0.50, random_state=random_state)
    val_rel_idx, test_rel_idx = next(gss_val.split(temp_df, groups=temp_groups))

    return (
        df.iloc[train_idx].reset_index(drop=True),
        temp_df.iloc[val_rel_idx].reset_index(drop=True),
        temp_df.iloc[test_rel_idx].reset_index(drop=True),
    )


def compute_balanced_weights(y_encoded: np.ndarray) -> Dict[int, float]:
    classes = np.unique(y_encoded)
    weights = compute_class_weight(class_weight="balanced", classes=classes, y=y_encoded)
    return {int(cls): float(w) for cls, w in zip(classes, weights)}
