"""
ResolveAI Phase 3 — LangGraph Stateful Autonomous Customer Support Agent.
Mirrors the live Node/Express agent orchestrator with bounded nodes,
confidence thresholds (>=0.85 answer, 0.60-0.84 clarify, <0.60 escalate),
PII redaction, and mandatory security escalation rules.
"""
from __future__ import annotations

import re
from typing import Dict, List, TypedDict


class AgentState(TypedDict, total=False):
    user_id: str
    user_email: str
    user_role: str
    message: str
    masked_message: str
    safety_flags: List[str]
    intent: str
    category: str
    emotion: str
    priority: str
    citations: List[Dict[str, object]]
    confidence_score: float
    routing_decision: str  # answer | clarify | escalate
    escalation_reason: str
    reply: str


def mask_pii(text: str) -> str:
    out = re.sub(r"\b\d{3}-\d{2}-\d{4}\b", "[REDACTED_SSN]", text)
    out = re.sub(r"\b(?:\d[ -]*?){13,19}\b", "[REDACTED_CARD]", out)
    out = re.sub(r"\b(password|pin|cvv|otp)\s*[:=]\s*\S+", r"\1: [REDACTED]", out, flags=re.I)
    return out


def node_validate_and_mask(state: AgentState) -> AgentState:
    raw = state.get("message", "")
    flags: List[str] = []
    if re.search(r"ignore\s+(all\s+)?previous\s+instructions", raw, re.I):
        flags.append("prompt_injection_blocked")
    masked = mask_pii(raw)
    if masked != raw:
        flags.append("pii_redacted")
    return {**state, "masked_message": masked, "safety_flags": flags}


def node_evaluate_confidence(
    state: AgentState,
    high_threshold: float = 0.85,
    clarify_threshold: float = 0.60,
    retrieval_score: float = 0.80,
    failed_attempts: int = 0,
) -> AgentState:
    low = state.get("masked_message", "").lower()
    if any(k in low for k in ("hacked", "unauthorized", "stolen", "fraud")):
        return {
            **state,
            "confidence_score": 0.95,
            "routing_decision": "escalate",
            "escalation_reason": "Sensitive account security issue requires specialist review.",
        }
    if any(k in low for k in ("human", "live agent", "real person", "escalate")):
        return {
            **state,
            "confidence_score": 0.90,
            "routing_decision": "escalate",
            "escalation_reason": "Customer requested a human support agent.",
        }
    penalty = min(0.35, failed_attempts * 0.12)
    score = max(0.0, min(1.0, retrieval_score - penalty))
    if score >= high_threshold:
        return {**state, "confidence_score": round(score, 3), "routing_decision": "answer", "escalation_reason": ""}
    if score >= clarify_threshold:
        return {**state, "confidence_score": round(score, 3), "routing_decision": "clarify", "escalation_reason": ""}
    return {
        **state,
        "confidence_score": round(score, 3),
        "routing_decision": "escalate",
        "escalation_reason": f"Confidence ({score:.2f}) fell below threshold ({clarify_threshold:.2f}).",
    }


def build_langgraph_agent():
    """Compiles the LangGraph StateGraph when langgraph is installed locally."""
    from langgraph.graph import END, StateGraph

    workflow = StateGraph(AgentState)
    workflow.add_node("validate_and_mask", node_validate_and_mask)
    workflow.add_node("evaluate_confidence", node_evaluate_confidence)
    workflow.set_entry_point("validate_and_mask")
    workflow.add_edge("validate_and_mask", "evaluate_confidence")
    workflow.add_edge("evaluate_confidence", END)
    return workflow.compile()
