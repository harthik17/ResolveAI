"""
ResolveAI Phase 4 — Prometheus Metrics Exposition Helper (FastAPI mirror).
"""
from __future__ import annotations

from prometheus_client import Counter, Gauge, Histogram, generate_latest

HTTP_REQUESTS = Counter("resolveai_http_requests_total", "Total HTTP requests", ["method", "route", "status"])
HTTP_LATENCY = Histogram("resolveai_http_latency_seconds", "HTTP request latency", ["route"])
LLM_TOKENS = Counter("resolveai_llm_tokens_total", "LLM tokens consumed", ["type"])
ACTIVE_INCIDENTS = Gauge("resolveai_incidents_active", "Active proactive incidents")
PENDING_GAPS = Gauge("resolveai_knowledge_gaps_pending", "Pending knowledge gaps awaiting review")
FAILED_JOBS = Gauge("resolveai_background_jobs_failed_total", "Failed background jobs")


def render_prometheus_metrics() -> bytes:
    return generate_latest()
