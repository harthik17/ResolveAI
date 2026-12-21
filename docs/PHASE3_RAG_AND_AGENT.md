# ResolveAI — Phase 3: Hybrid RAG & Autonomous Customer Support Agent

Phase 3 extends ResolveAI (preserving 100% of Phase 1 & Phase 2 portals, auth, WebSockets, ticket workflows, PostgreSQL schema, and ML models) with a grounded Retrieval-Augmented Generation (RAG) pipeline, 3-tier isolated customer memory, fictional sandbox commerce tools, and a bounded autonomous AI agent.

## 1. Dual Architecture (Live Runtime + Local Python Mirror)

| Layer | Live AI Studio Preview Runtime (`tsx server.ts`) | Local VS Code Python Mirror (`backend/`) |
| --- | --- | --- |
| API & Streaming | Express + SSE (`/api/agent-chat/stream`) | FastAPI (`/api/rag/*`) |
| Knowledge Storage | Cloud SQL PostgreSQL (`knowledge_documents`, `document_chunks`) | ChromaDB Persistent (`backend/rag/chroma_store.py`) |
| Embeddings | Local 128-dim hashed n-gram vector (zero-latency fallback) | `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` |
| Hybrid Retrieval | BM25 + Cosine Similarity + RRF reranking + `accessScope` | `rank-bm25` + ChromaDB cosine + RRF (`hybrid_retriever.py`) |
| Autonomous Agent | 16-node bounded state pipeline (`server/agent-engine.ts`) | LangGraph `StateGraph` (`backend/agent/graph.py`) |
| LLM Provider | Configurable env-driven router (`gemini`, `openai_compatible`, `ollama`) | `backend/agent/llm_factory.py` |

## 2. Fictional Demonstration Policies & Sandbox Data

All seeded policy documents (11 topics: Refund, Returns, Shipping, Cancellation, Payment, Warranty, Product Specs, Account Recovery, Troubleshooting, FAQs, and Internal Agent Playbook) and `sandbox_orders` (`ORD-4821`, `ORD-5104`, `ORD-5290`, `ORD-4955`, `ORD-5011`) are explicitly flagged as **fictional demonstration data**. No real commerce transactions or customer records exist.

## 3. Environment Variables (No UI Key Inputs)

Configure in `.env` / AI Studio Secrets (see `.env.example`):

- `LLM_PROVIDER`: `gemini` | `openai_compatible` | `ollama`
- `GEMINI_API_KEY` & `GEMINI_MODEL=gemini-helium`
- `OPENAI_API_BASE`, `OPENAI_API_KEY`, `OPENAI_MODEL=gpt-4o-mini`
- `OLLAMA_BASE_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL=llama3.2:3b`
- `CHUNK_SIZE_TOKENS=500`, `CHUNK_OVERLAP_TOKENS=75`
- `CONFIDENCE_ANSWER_THRESHOLD=0.85`, `CONFIDENCE_CLARIFY_THRESHOLD=0.60`

If `GEMINI_API_KEY` is unset or an external LLM call fails, the runtime reports the condition transparently and returns grounded policy citations without pretending an LLM generated the reply.

## 4. Confidence-Based Routing & Safety Controls

- **≥ 85%**: Grounded policy answer with inline document/section/page citations.
- **60% – 84%**: Clarification request before finalizing a recommendation.
- **< 60%**: Automatic escalation ticket creation, online agent assignment, notifications, and handover summary.
- **Mandatory Escalations**: Human agent requests, account security/fraud incidents, 2+ previously failed solutions, missing policy documentation, sensitive authorization actions, or high-value refund exceptions (> $500).
- **Security Safeguards**: PII redaction (cards, SSNs, secrets, phone numbers), prompt-injection detection across user messages and retrieved chunks, strict per-customer isolation on memory/orders/tickets, role-based `accessScope` filtering on KB docs, per-user rate limiting (20 req/min), token & latency audit logging (`agent_runs`, `agent_tool_calls`).

## 5. Local Windows Setup (VS Code)

```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload --port 8000
```

Run the 100+ query RAG evaluation bank against the live server:

```powershell
python evaluation/evaluate_rag_agent.py
```

## 6. External Items Needed for Full Production Capabilities

- Live `GEMINI_API_KEY` (or `OPENAI_API_KEY` + `OPENAI_API_BASE` or local Ollama server) for generative synthesis.
- Trained Phase 2 Google Colab artifacts placed in `models/artifacts/` for calibrated ML inference instead of pre-training stubs.
- Local ChromaDB + Sentence Transformers Python runtime if running multilingual dense vector embeddings offline.

## 7. Phase 4 Readiness

Phase 3 exposes clean audit tables (`agent_runs`, `agent_tool_calls`, `document_chunks`, `sandbox_orders`, `verified_solutions`), SSE streaming, and real feedback/outcome collection hooks ready for Phase 4 voice ASR/TTS, automated retraining loops, and full observability dashboards.
