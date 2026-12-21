"""
ResolveAI Phase 3 — FastAPI Router for Hybrid RAG & Autonomous Agent Reference Endpoints.
"""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend.agent.graph import node_evaluate_confidence, node_validate_and_mask
from backend.agent.llm_factory import get_llm_config

router = APIRouter(prefix="/api/rag", tags=["Phase 3 RAG & Agent"])


class AgentPreviewRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    retrieval_score: float = Field(0.82, ge=0.0, le=1.0)
    failed_attempts: int = Field(0, ge=0, le=10)


@router.get("/providers")
def list_providers():
    return get_llm_config()


@router.post("/agent/preview-routing")
def preview_routing(req: AgentPreviewRequest):
    state = node_validate_and_mask({"message": req.message})
    out = node_evaluate_confidence(
        state,
        retrieval_score=req.retrieval_score,
        failed_attempts=req.failed_attempts,
    )
    return out
