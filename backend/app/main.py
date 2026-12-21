"""
ResolveAI — FastAPI + WebSocket Reference Entry Point (Phase 1 Blueprint).
For the live interactive runtime inside AI Studio, the Node/Express + Cloud SQL
PostgreSQL server at ../server.ts mirrors these exact APIs and 16-table schema.
"""
from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from backend.app.routers.ai import router as ai_router
from backend.app.routers.rag import router as rag_router
from backend.monitoring.prometheus_metrics import render_prometheus_metrics

app = FastAPI(
    title="ResolveAI API",
    description="AI-Powered Autonomous Customer Support & Intelligent Resolution Platform (Phase 4)",
    version="4.0.0-phase4",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ai_router)
app.include_router(rag_router)


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "ResolveAI FastAPI", "phase": "Phase 4"}


@app.get("/metrics")
def prometheus_metrics():
    return Response(content=render_prometheus_metrics(), media_type="text/plain; version=0.0.4; charset=utf-8")

