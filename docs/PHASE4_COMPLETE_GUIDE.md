# ResolveAI Phase 4 — Complete Architecture, Operations & Verification Guide

## 1. System Architecture
```text
Browser (React 19 + Vite + Tailwind v4)
  ├── Customer Portal (Chat, Voice Studio, TTS, Tickets, Memory, Settings)
  ├── Agent Workbench (Queue, ML Intelligence, Simulator, Translate, Timeline)
  └── Admin Console (Overview, Real-Time Analytics, Incidents, Knowledge Gaps, Learning & Jobs, KB, Audit)
         │  HTTPS / SSE / WebSockets (/api/*, /metrics, /ws)
         ▼
Node.js Express Server (server.ts, port 3000)
  ├── Auth (Firebase Google + scrypt/JWT Bearer, RBAC)
  ├── Phase 3 Hybrid RAG (BM25 + vector RRF, 500/75 chunks, citations) & Agent Engine (Gemini)
  ├── Phase 4 Services (Multilingual detect/translate, Incident scan, Gap scan, Feedback PII sync, Job runner, PDF/CSV export)
  └── Prometheus Metrics (/metrics)
         │
         ▼
Cloud SQL PostgreSQL (30 tables via Drizzle ORM)

Optional Local/Container Python Mirrors (backend/ & notebooks/)
  ├── faster-whisper quantized int8 CPU voice service (backend/voice/whisper_service.py)
  ├── DBSCAN + Isolation Forest incident detector (backend/proactive/incident_detector.py)
  ├── Knowledge gap impact scorer (backend/knowledge/gap_detector.py)
  ├── Celery + Redis async worker & beat schedule (backend/worker/celery_app.py)
  └── Google Colab retraining notebook (notebooks/08_phase4_feedback_retraining.ipynb)
```

## 2. Autonomous AI Agent & Proactive Workflow
```text
Customer Input (Text or Voice → Editable Transcript)
  → Auto Language Detect (EN / TE / HI / TA / ES / FR / DE)
  → PII Safety Check & Isolated Customer Memory Fetch
  → Hybrid RAG Retrieval (RBAC-filtered fictional demonstration policies)
  → Confidence Gate:
      High confidence  → Grounded reply + citations + TTS playback
      Medium confidence → Clarifying question
      Low / Urgent / Human request → Auto-ticket escalation + Agent Handover
  → Post-Interaction Loop:
      Low-confidence runs → Knowledge Gap Queue (admin approval required before KB publish)
      Repeated complaint bursts → Incident Detection (admin approval required before bulk notify)
      Ratings & outcomes → PII-masked Feedback Dataset → Admin verify → Colab Retraining Gate
```

## 3. Database Summary (30 Tables)
- **Phase 1**: `roles`, `users`, `agents`, `conversations`, `messages`, `tickets`, `ticket_history`, `ticket_assignments`, `feedback`, `attachments`, `notifications`, `customer_memory`, `ai_predictions`, `knowledge_documents`, `ai_models`, `activity_logs`
- **Phase 2**: `model_metrics`, `resolution_simulations`, `emotion_events`, `feedback_outcomes`
- **Phase 3**: `document_chunks`, `rag_settings`, `agent_runs`, `agent_tool_calls`, `sandbox_orders`
- **Phase 4**: `incidents`, `knowledge_gaps`, `feedback_training_records`, `background_jobs`, `alert_cooldowns`

## 4. Phase 4 API Reference
| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/metrics` | Public/Scrape | Prometheus exposition format metrics |
| `POST` | `/api/voice/detect-language` | Auth | Detect `en`/`te`/`hi`/`ta`/`es`/`fr`/`de`, mixed-language, preserved entities |
| `POST` | `/api/voice/translate` | Auth | Server-side translation preserving order IDs, amounts & codes |
| `GET` | `/api/phase4/incidents` | Agent/Admin | List proactive incidents |
| `POST` | `/api/phase4/incidents/scan` | Admin | Run anomaly & clustering scan job |
| `PATCH` | `/api/phase4/incidents/:id` | Admin | Update incident status/severity/draft |
| `POST` | `/api/phase4/incidents/:id/approve-notify` | Admin | Approve & send deduplicated bulk customer alerts |
| `GET` | `/api/phase4/knowledge-gaps` | Admin | List ranked knowledge gaps |
| `POST` | `/api/phase4/knowledge-gaps/scan` | Admin | Cluster low-confidence/escalated runs |
| `PATCH` | `/api/phase4/knowledge-gaps/:id` | Admin | Edit draft / approve / reject |
| `POST` | `/api/phase4/knowledge-gaps/:id/publish` | Admin | Publish approved draft to KB & reindex |
| `GET` | `/api/phase4/feedback-dataset` | Admin | View sanitized feedback training records |
| `POST` | `/api/phase4/feedback-dataset/sync` | Admin | Sync ratings/comments with PII masking & dedup |
| `PATCH` | `/api/phase4/feedback-dataset/:id/verify` | Admin | Toggle human verification flag |
| `GET` | `/api/phase4/feedback-dataset/export` | Admin | Download verified CSV for Colab retraining |
| `GET` | `/api/phase4/analytics` | Admin | Real-time Phase 4 KPIs, histogram, emotions, heatmap |
| `GET` | `/api/phase4/analytics/report.pdf` | Admin | Executive PDF report download |
| `GET` | `/api/phase4/analytics/report.csv` | Admin | Analytics CSV download |
| `GET` | `/api/phase4/jobs` | Admin | Background job queue history |
| `POST` | `/api/phase4/jobs/enqueue` | Admin | Execute background scan/sync/eval job |
| `GET` | `/api/phase4/memory/timeline/:customerId` | Owner/Staff | Isolated customer memory timeline |
| `GET` | `/api/phase4/simulator/calibration` | Agent/Admin | Brier score & drift indicator |

## 5. Windows Laptop Setup (Intel Core i7 / 16 GB RAM)
1. Install Node.js 22+, Python 3.11+, and optionally Docker Desktop with WSL2 backend.
2. Copy `.env.example` to `.env` and supply `DATABASE_URL`, `SESSION_SECRET`, and `GEMINI_API_KEY`.
3. **Run lightweight stack (recommended for 16 GB RAM)**:
   ```bash
   docker compose -f docker-compose.lightweight.yml up --build
   ```
4. **Full stack (Redis + Celery + ChromaDB + Grafana + Prometheus)**:
   ```bash
   docker compose up --build
   ```
5. **Local Python voice transcription (`faster-whisper`)**: defaults to `WHISPER_MODEL_SIZE=small`, `WHISPER_COMPUTE_TYPE=int8`, `WHISPER_DEVICE=cpu` to fit comfortably in 16 GB RAM and deletes ephemeral audio files immediately after transcription.

## 6. Database Backup & Restore
```bash
DATABASE_URL="postgresql://..." ./scripts/backup_db.sh ./backups
DATABASE_URL="postgresql://..." ./scripts/restore_db.sh ./backups/resolveai_TIMESTAMP.sql.gz
```

## 7. Honest Feature Completion Checklist
### Live & Verified in This Web Runtime
- 30-table Cloud SQL PostgreSQL schema, auth (Google Sign-In + scrypt/JWT), RBAC, WebSockets.
- Voice Studio UI (mic permission, waveform canvas, duration timer, editable transcript, auto language detection, TTS play/pause/stop/speed/mute, zero audio retention).
- Multilingual support for English (`en`), Telugu (`te`), Hindi (`hi`), Tamil (`ta`), plus `es`/`fr`/`de`, with server-side entity-preserving translation.
- Proactive incident detection, cooldown deduplication, admin-approved bulk notifications.
- Knowledge gap detection, impact ranking, inline edit, approve/reject, publish & reindex into KB (never auto-published).
- Continuous learning feedback sync with PII masking, dedup, human verification gate, and CSV export.
- Real-time analytics dashboard with heatmap, WebSocket live refresh, CSV & PDF report downloads.
- DB-backed background job runner and live `GET /metrics` Prometheus exposition endpoint.
- Customer Memory Timeline (strictly isolated) & Resolution Simulator calibration/drift readout.

### Optional External / Local Infrastructure (Code Provided, Not Running Inside Sandbox)
- Docker Compose stacks (`docker-compose.yml` & `docker-compose.lightweight.yml`), Grafana UI, Prometheus scraper container.
- Python `faster-whisper`, ChromaDB server, Redis/Celery worker & beat daemon (`backend/`).
- GPU retraining via Google Colab notebook (`notebooks/08_phase4_feedback_retraining.ipynb`).
