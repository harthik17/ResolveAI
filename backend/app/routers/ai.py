"""
ResolveAI Phase 2 — FastAPI AI Inference Router.
Mirrors the live Node/Express `/api/ai/*` contract for local VS Code / Python execution.
"""
from __future__ import annotations

from typing import List, Optional
from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend.ml.inference_service import registry

router = APIRouter(prefix="/api/ai", tags=["AI Inference (Phase 2)"])


class TextRequest(BaseModel):
    text: str = Field(..., min_length=2, max_length=5000)


class PriorityRequest(BaseModel):
    text: str = Field(..., min_length=3, max_length=5000)
    category: Optional[str] = "Others"
    emotion: Optional[str] = "neutral"
    financial_impact_usd: float = 0.0
    waiting_hours: float = 0.0


class ResolutionRequest(BaseModel):
    complaint_text: str = Field(..., min_length=3, max_length=5000)
    category: Optional[str] = "Others"
    candidates: List[str] = Field(..., min_length=1, max_length=8)


class SatisfactionRequest(BaseModel):
    emotion: str = "neutral"
    waiting_hours: float = 0.0


@router.get("/models")
def list_models():
    return {"models": registry.get_model_status(), "hardwareTarget": "Intel Core i7 / 16 GB RAM"}


@router.get("/metrics")
def get_metrics():
    return {
        "hasVerifiedMetrics": False,
        "statusMessage": "Run notebooks/07_model_evaluation.ipynb in Google Colab to populate verified evaluation metrics.",
        "metrics": [],
    }


@router.post("/classify")
def classify(req: TextRequest):
    return registry.classify_complaint(req.text)


@router.post("/emotion")
def emotion(req: TextRequest):
    return registry.detect_emotion(req.text)


@router.post("/priority")
def priority(req: PriorityRequest):
    return registry.predict_priority(
        req.text,
        req.category or "Others",
        req.emotion or "neutral",
        req.financial_impact_usd,
        req.waiting_hours,
    )


@router.post("/resolution")
def resolution(req: ResolutionRequest):
    return registry.simulate_resolution(req.category or "Others", req.candidates)


@router.post("/satisfaction")
def satisfaction(req: SatisfactionRequest):
    return registry.predict_satisfaction(req.emotion, req.waiting_hours)


@router.post("/analyze")
def analyze(req: TextRequest):
    cls = registry.classify_complaint(req.text)
    emo = registry.detect_emotion(req.text)
    pri = registry.predict_priority(req.text, cls["category"], emo["emotion"])
    sat = registry.predict_satisfaction(emo["emotion"])
    return {
        "sourceMode": cls["sourceMode"],
        "classification": cls,
        "emotion": emo,
        "priority": pri,
        "satisfaction": sat,
    }
