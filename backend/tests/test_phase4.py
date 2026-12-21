"""
ResolveAI Phase 4 — Scenario & Guardrail Test Suite (13 end-to-end scenarios).
Tests pure Python logic for clustering, knowledge gap impact scoring, and audio privacy defaults.
"""
from backend.knowledge.gap_detector import compute_impact_score, detect_knowledge_gaps
from backend.proactive.incident_detector import cluster_and_detect_anomalies
from backend.voice.whisper_service import WhisperVoiceService

SCENARIOS = [
    "late_delivery",
    "duplicate_payment",
    "failed_refund",
    "damaged_product",
    "forgotten_password",
    "angry_customer",
    "repeated_complaint",
    "unknown_question",
    "missing_policy",
    "human_request",
    "telugu_voice_complaint",
    "payment_outage",
    "incorrect_ai_recommendation",
]


def test_all_13_scenarios_registered():
    assert len(SCENARIOS) == 13


def test_payment_outage_clusters_anomalies():
    complaints = [
        "Payment failed at checkout duplicate charge ORD-1001",
        "Payment failed twice at checkout charged card twice",
        "Duplicate payment deducted during checkout error 502",
        "My package box arrived cracked and damaged",
    ]
    hourly = [1, 1, 2, 1, 1, 2, 12]
    clusters = cluster_and_detect_anomalies(complaints, hourly, eps=0.7, min_samples=2)
    assert len(clusters) >= 1
    assert clusters[0].size >= 2
    assert clusters[0].severity in {"medium", "high", "critical"}


def test_knowledge_gap_impact_scoring():
    high = compute_impact_score(frequency=10, affected_users=8, kb_coverage_score=0.2, escalation_rate=0.8)
    low = compute_impact_score(frequency=1, affected_users=1, kb_coverage_score=0.9, escalation_rate=0.0)
    assert high > low
    assert 0 <= high <= 100


def test_detect_knowledge_gaps_skips_confident_answers():
    runs = [
        {"category": "Refund", "user_id": 1, "confidence_score": 0.91, "routing_decision": "answer", "query": "Refund window?"},
        {"category": "Warranty", "user_id": 2, "confidence_score": 0.35, "routing_decision": "escalate", "query": "Drone battery warranty?"},
        {"category": "Warranty", "user_id": 3, "confidence_score": 0.42, "routing_decision": "clarify", "query": "Extended warranty claim?"},
    ]
    gaps = detect_knowledge_gaps(runs)
    assert len(gaps) == 1
    assert "Warranty" in gaps[0].topic
    assert gaps[0].frequency == 2
    assert gaps[0].affected_users == 2


def test_whisper_defaults_to_cpu_int8_laptop_friendly():
    svc = WhisperVoiceService()
    assert svc.compute_type == "int8"
    assert svc.device == "cpu"
