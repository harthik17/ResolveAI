# ResolveAI — AI-Powered Autonomous Customer Support & Intelligent Resolution Platform

ResolveAI is a complete **4-Phase** full-stack e-commerce customer support platform combining role-based portals (**Customer**, **Support Agent**, **Admin**), PostgreSQL persistence (30 tables), real-time WebSockets, ML triage models, Hybrid RAG with citations, an autonomous support agent, **voice & multilingual interaction (English, Telugu, Hindi, Tamil)**, proactive incident detection, knowledge gap review, continuous feedback learning, Prometheus telemetry, and Docker deployment configs.

## Live Capabilities (Phases 1–4)
- **Customer Portal**: Registration, login, Google Sign-In, password reset, AI chat with SSE streaming, citations, follow-ups, memory drawer, summary drawer, **voice recording studio with live waveform + editable transcript + TTS playback (`en`, `te`, `hi`, `ta`, `es`, `fr`, `de`)**, tracked tickets, notifications, and settings.
- **Support Agent Workbench**: Live ticket queue, internal notes, assignment/transfer, ML Intelligence analysis, emotion timeline, AI Resolution Simulator with outcome logging, **multilingual entity-preserving translate**, **isolated Customer Memory Timeline**, and **simulator calibration/drift readout**.
- **Admin Console**: Overview metrics, **Real-Time Phase 4 Analytics** (confidence histogram, emotion distribution, category × priority heatmap, CSV + PDF export), **Proactive Incidents** (anomaly scan + admin-approved bulk notifications), **Knowledge Gaps** (impact ranking + inline draft edit + approve/reject/publish & reindex), **Learning & Jobs** (PII-masked feedback sync, human verify checkbox, Colab CSV export, DB-backed background task runner), Knowledge Base manager, Agent Runs audit, AI Models registry, Users, Agents, Roles, and Activity Logs.
- **Observability**: Live Prometheus exposition endpoint at `GET /metrics`, plus `monitoring/prometheus.yml`, `monitoring/alerts.yml`, and `monitoring/grafana-dashboard.json`.

## Quick Commands
- **Unit tests (Node)**: `npx --yes tsx --test tests/domain.test.ts tests/ml-logic.test.ts tests/rag-logic.test.ts tests/phase4-logic.test.ts`
- **Build & lint**: `npm run build && npm run lint`
- **Lightweight Docker (Windows i7 / 16 GB RAM)**: `docker compose -f docker-compose.lightweight.yml up --build`
- **Full Docker Stack**: `docker compose up --build`
- **Database Backup / Restore**: `./scripts/backup_db.sh` and `./scripts/restore_db.sh <archive.sql.gz>`

See [docs/PHASE4_COMPLETE_GUIDE.md](./docs/PHASE4_COMPLETE_GUIDE.md) for architecture diagrams, API reference, Windows/VS Code/Colab instructions, troubleshooting, and the honest completion checklist.
