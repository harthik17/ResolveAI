"""
ResolveAI Phase 4 — Knowledge Gap Detector.
Clusters unanswered or low-confidence support queries and scores business impact.
Draft articles must be reviewed and approved by a human admin before KB publishing.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List


@dataclass
class KnowledgeGapCandidate:
    topic: str
    frequency: int
    affected_users: int
    kb_coverage_score: float
    escalation_rate: float
    impact_score: float
    sample_queries: List[str]


def compute_impact_score(
    frequency: int,
    affected_users: int,
    kb_coverage_score: float,
    escalation_rate: float,
) -> float:
    coverage_deficit = max(0.0, 1.0 - max(0.0, min(1.0, kb_coverage_score)))
    raw = (
        frequency * 1.4
        + affected_users * 2.2
        + coverage_deficit * 30.0
        + max(0.0, min(1.0, escalation_rate)) * 25.0
    )
    return round(min(100.0, raw), 2)


def detect_knowledge_gaps(runs: List[Dict]) -> List[KnowledgeGapCandidate]:
    buckets: Dict[str, List[Dict]] = {}
    for run in runs:
        if run.get("confidence_score", 1.0) >= 0.72 and run.get("routing_decision") == "answer":
            continue
        topic = str(run.get("category") or "General").strip()
        buckets.setdefault(topic, []).append(run)

    candidates: List[KnowledgeGapCandidate] = []
    for topic, items in buckets.items():
        users = len({r.get("user_id") for r in items if r.get("user_id") is not None})
        avg_conf = sum(float(r.get("confidence_score", 0.3)) for r in items) / max(len(items), 1)
        escalated = sum(1 for r in items if r.get("routing_decision") == "escalate")
        esc_rate = escalated / max(len(items), 1)
        impact = compute_impact_score(len(items), max(users, 1), avg_conf, esc_rate)
        candidates.append(
            KnowledgeGapCandidate(
                topic=f"{topic} policy coverage gap",
                frequency=len(items),
                affected_users=max(users, 1),
                kb_coverage_score=round(avg_conf, 3),
                escalation_rate=round(esc_rate, 3),
                impact_score=impact,
                sample_queries=[str(r.get("query", ""))[:180] for r in items[:5] if r.get("query")],
            )
        )

    return sorted(candidates, key=lambda c: c.impact_score, reverse=True)
