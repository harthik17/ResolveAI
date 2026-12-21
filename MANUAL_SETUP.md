# ResolveAI — Manual Setup Guide (All 4 Phases)

> **Security notice**: Never paste API keys into chat prompts, frontend files, or public repositories. A Google API key was placed into your local gitignored `.env` (`c:\Users\harth\Downloads\resolveai\.env`) without writing it to any tracked file or doc. **Because it was shared in chat, revoke and rotate it immediately** in Google AI Studio / Google Cloud Console and replace `GEMINI_API_KEY` in `.env`.

> **Important repository layout vs. generic checklist**
> - The **live full-stack app runs from the workspace root** (`server.ts`, `server/`, `src/`), serving **both** React frontend and Express/WebSocket backend on **`http://localhost:3000`** (not `5173` / `8000`).
> - `frontend/` only contains `README.md`.
> - `backend/` is a **Python FastAPI reference mirror** (`backend.app.main:app`, not `main:app`). There is no `alembic.ini` or Alembic `versions/` folder; database schema management uses **Drizzle ORM** (`src/db/schema.ts`, 30 tables).
> - **Git warning**: `git` currently resolves to `C:\Users\harth\Downloads` (the parent folder), not `C:\Users\harth\Downloads\resolveai`. Run `git init` inside `c:\Users\harth\Downloads\resolveai` before committing so you never accidentally stage unrelated files in `Downloads`.

---

## 1. Software You Must Install

Already verified on this machine:
- **Python**: `3.11.9` (`C:\Users\harth\AppData\Local\Programs\Python\Python311\python.exe`)
- **Node.js**: `v24.11.0` (`C:\Program Files\nodejs\node.exe`) — *Note*: `@firebase/*` packages warn they want `>=24.12.0` (`EBADENGINE`).
- **npm**: `11.6.1`
- **Git**: `2.52.0.windows.1`
- **Docker Desktop CLI**: `29.8.2` (WSL 2 default distro `Ubuntu` is installed, but the **Docker daemon is currently stopped**).

Still needed locally:

### 1.1 PostgreSQL 16 (or start Docker Desktop and use `deployment/docker-compose.yml`)
- **Option A — Use Docker Desktop (recommended for 16 GB RAM; avoids installing local Postgres)**
  - Start **Docker Desktop** from the Windows Start Menu and wait until the engine shows "Running".
  - Official link: https://www.docker.com/products/docker-desktop/
  - Exact PowerShell command (in `c:\Users\harth\Downloads\resolveai`):
    ```powershell
    docker info --format "{{.ServerVersion}}"
    ```
  - Expected output: a server version string like `29.x.x` (no `npipe:////./pipe/dockerDesktopLinuxEngine` error).
- **Option B — Install PostgreSQL natively on Windows**
  - Official link: https://www.postgresql.org/download/windows/
  - Include **PostgreSQL Server**, **pgAdmin 4**, and **Command Line Tools** (`psql`).
  - Remember the `postgres` superuser password you set during installation.
  - Exact PowerShell verification (after restarting terminal):
    ```powershell
    psql --version
    Get-Service -Name '*postgres*'
    ```
  - Expected output: `psql (PostgreSQL) 16.x` (or newer) and service status `Running`.

### 1.2 Upgrade Node.js (optional, recommended)
- Official link: https://nodejs.org/
- Why: Removes the `EBADENGINE` warning from `@firebase/*` requiring `>=24.12.0` (current: `v24.11.0`).
- Verification:
  ```powershell
  node --version
  ```
  Expected output: `v24.12.0` or newer LTS.

### 1.3 Postman (optional, for manual API testing)
- Official link: https://www.postman.com/downloads/
- Verification: Open Postman and import/hit `http://localhost:3000/api/health`. Expected JSON: `{"status":"ok","service":"ResolveAI","phase":"Phase 4"}`.

### 1.4 Ollama (optional, only if using offline LLM instead of Gemini)
- Official link: https://ollama.com/download
- Verification:
  ```powershell
  ollama --version
  ollama pull llama3.2:3b
  ```
  Expected output: model pull finishes and `http://127.0.0.1:11434` responds.

---

## 2. External Accounts You Must Create

| Account | Purpose | Official Link | Verification |
| --- | --- | --- | --- |
| **Google AI Studio** | Obtain/rotate Gemini API key for Phase 3 RAG/Agent | https://aistudio.google.com/ | Sign in and view **Get API key** page |
| **Kaggle** | Download Kaggle ticket & Olist datasets (Phase 2) | https://www.kaggle.com/ | Account verified; API token `kaggle.json` downloadable if using CLI |
| **Hugging Face** | Download Bitext, GoEmotions, Banking77, CARER & pretrained mBERT/MiniLM | https://huggingface.co/ | Sign in; accept any dataset terms if prompted |
| **Google Colab + Google Drive** | Free T4 GPU training & checkpoint storage (Phase 2) | https://colab.research.google.com/ and https://drive.google.com/ | Open a blank notebook and confirm `T4 GPU` is selectable |
| **Email provider (SMTP/Resend/SendGrid)** | Required only if you wire real password reset emails (Phase 1) | https://resend.com/ or Gmail App Passwords | Provider dashboard shows verified sender/API key |
| **OpenAI (optional)** | Only if setting `LLM_PROVIDER=openai_compatible` | https://platform.openai.com/ | Billing active and secret key created |
| **Hosting account (optional, Phase 4)** | Public deployment (e.g., Render / Railway / Cloud Run / VPS) | https://render.com/ or https://cloud.google.com/run | Account ready for Docker deployment |

---

## 3. API Keys You Must Obtain

| Key | Where to Get | Exact Filename & Folder | Verification |
| --- | --- | --- | --- |
| **`GEMINI_API_KEY`** (rotate exposed key!) | https://aistudio.google.com/apikey | `c:\Users\harth\Downloads\resolveai\.env` | `POST /api/agent-chat/stream` returns `isLiveModel: true` (no `errorNotice`) |
| **`OPENAI_API_KEY`** (optional) | https://platform.openai.com/api-keys | `c:\Users\harth\Downloads\resolveai\.env` | Used only when `LLM_PROVIDER=openai_compatible` and `OPENAI_API_BASE` is set |
| **Kaggle `kaggle.json`** (optional for CLI downloads) | Kaggle → Account → **Create New Token** | `C:\Users\harth\.kaggle\kaggle.json` | `kaggle datasets list -s "customer support"` returns results |
| **Email API key / SMTP password** (optional) | Your email provider dashboard | `c:\Users\harth\Downloads\resolveai\.env` *(note: app code does not currently send emails — see Section 12)* | Only active after adding an email client (e.g., `nodemailer` or `resend`) to `server.ts` |

> **Format note on your pasted key**: The key you pasted starts with `AQ.` (not the classic AI Studio `AIza...` prefix). Verify it works with `@google/genai` against `GEMINI_MODEL=gemini-helium` (or switch `GEMINI_MODEL` to a model enabled on your account, e.g. `gemini-2.5-flash`). If authentication fails, generate a new key at https://aistudio.google.com/apikey and rotate the old one.

---

## 4. Environment Variables You Must Configure

### 4.1 Root runtime env file: `c:\Users\harth\Downloads\resolveai\.env`
Created automatically during this session with a cryptographically generated 64-hex-char `JWT_SECRET` and your provided `GEMINI_API_KEY` (not printed anywhere). You still need to configure/verify:

| Variable | Current State | What You Must Set |
| --- | --- | --- |
| `DATABASE_URL` | Commented out | Uncomment and set `postgresql://postgres:YOUR_PASSWORD@localhost:5432/resolveai` (or `postgresql://resolveai:YOUR_PASSWORD@localhost:5432/resolveai` if using Docker). Note: `src/db/index.ts` and `src/db/drizzle.config.ts` now accept `DATABASE_URL` **or** `SQL_HOST`/`SQL_USER`/`SQL_PASSWORD`/`SQL_DB_NAME`. |
| `GEMINI_API_KEY` | Set from your chat prompt | **Rotate immediately** and replace with a fresh key |
| `GEMINI_MODEL` | `gemini-helium` | Confirm your API key has access to `gemini-helium`; if not, set a model available in your AI Studio account |
| `JWT_SECRET` | Real CSPRNG 64-hex value generated | Keep secret; do not commit |
| `APP_URL` | `http://localhost:3000` | Update only for public deployment |
| `ALLOW_DEMO_ACCOUNTS` | `true` | Set `false` for production deployment (also disables returning `previewResetToken` in `/api/auth/forgot-password`) |
| `WHISPER_MODEL_SIZE` | `small` | Used by Python `backend/voice/whisper_service.py` (`small`, `cpu`, `int8`) |
| `REDIS_URL` | `redis://localhost:6379/0` | Used only by optional Python Celery worker (`backend/worker/celery_app.py`) |
| `CHROMA_PERSIST_DIR` | `./chroma_db` | Used only by optional Python ChromaDB store (`backend/rag/chroma_store.py`) |

- **Generate a fresh JWT secret anytime (PowerShell):**
  ```powershell
  python -c "import secrets; print(secrets.token_hex(32))"
  ```
  Expected output: a 64-character lowercase hex string.
- **Verify `.env` loads without printing secret values:**
  ```powershell
  Set-Location c:\Users\harth\Downloads\resolveai
  node -e "import('dotenv/config').then(() => console.log({ hasDbUrl: Boolean(process.env.DATABASE_URL), hasSqlHost: Boolean(process.env.SQL_HOST), jwtLen: (process.env.JWT_SECRET||'').length, hasGemini: Boolean(process.env.GEMINI_API_KEY), model: process.env.GEMINI_MODEL }))"
  ```
  Expected output: `hasDbUrl: true` (once configured), `jwtLen: 64`, `hasGemini: true`.

### 4.2 Optional Python mirror env file: `c:\Users\harth\Downloads\resolveai\backend\.env`
Only needed if running `uvicorn backend.app.main:app` separately.
```powershell
Copy-Item c:\Users\harth\Downloads\resolveai\backend\.env.example c:\Users\harth\Downloads\resolveai\backend\.env
```
Edit `DATABASE_URL` (`postgresql+psycopg://...`) and `JWT_SECRET_KEY` (use a newly generated 64-hex secret).

---

## 5. Datasets You Must Download (Phase 2)

Target folder: `c:\Users\harth\Downloads\resolveai\datasets\` (or `My Drive/ResolveAI_Phase2/data/` for Google Colab). Currently **no CSV datasets exist** in `datasets/` — only `DATASETS.md`, `README.md`, and `generate_synthetic_dataset.py`.

Verified public datasets documented in [datasets/DATASETS.md](./datasets/DATASETS.md):

| Model | Dataset & Official Link | License | Target Location |
| --- | --- | --- | --- |
| Model 1 (Complaint) | [Bitext Customer Support Dataset](https://huggingface.co/datasets/bitext/Bitext-customer-support-llm-chatbot-training-dataset) | `cdla-sharing-1.0` | Loaded directly in Colab (`load_dataset(...)`) |
| Model 1 (Finance intents) | [PolyAI Banking77](https://huggingface.co/datasets/PolyAI/banking77) | `cc-by-4.0` | Loaded directly in Colab |
| Model 2 (Emotion) | [Google GoEmotions](https://huggingface.co/datasets/google-research-datasets/go_emotions) | `Apache-2.0` | Loaded directly in Colab |
| Model 2 (Auxiliary) | [CARER Emotion (`dair-ai/emotion`)](https://huggingface.co/datasets/dair-ai/emotion) | `other` (verify commercial terms) | Loaded directly in Colab |
| Models 1, 3, 4, 5 | [Kaggle Customer Support Ticket Dataset](https://www.kaggle.com/datasets/suraj520/customer-support-ticket-dataset) | `CC0` | `datasets\raw\customer_support_tickets.csv` |
| Conversation Emotion | [Customer Support on Twitter](https://www.kaggle.com/datasets/thoughtvector/customer-support-on-twitter) | `CC BY-NC-SA 4.0` | `datasets\raw\` |
| Models 3, 5 (CSAT/Delivery) | [Brazilian E-Commerce (Olist)](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce) | `CC BY-NC-SA 4.0` | `datasets\raw\` |

- **Exact PowerShell command (optional local Kaggle downloads after configuring `kaggle.json`):**
  ```powershell
  pip install kaggle
  New-Item -ItemType Directory -Force -Path c:\Users\harth\Downloads\resolveai\datasets\raw | Out-Null
  kaggle datasets download -d suraj520/customer-support-ticket-dataset -p c:\Users\harth\Downloads\resolveai\datasets\raw --unzip
  kaggle datasets download -d olistbr/brazilian-ecommerce -p c:\Users\harth\Downloads\resolveai\datasets\raw --unzip
  ```
- **Synthetic pipeline-test dataset only (never use as real evaluation data):**
  ```powershell
  Set-Location c:\Users\harth\Downloads\resolveai
  python datasets/generate_synthetic_dataset.py --rows 1200 --out datasets/synthetic_pipeline_test.csv
  ```
- **Verification:** Confirm downloaded CSVs exist in `datasets\raw\` and inspect column names and license terms before training.

> **Important note on Model 4 (Resolution Simulator)**: Public datasets do not contain paired counterfactual `(complaint, candidate_solution, resolved_bool)` outcomes. Collect real labeled rows from the running app's **Agent Workbench → Resolution Simulator** (`Worked` / `Failed` buttons), which writes to `resolution_simulations`.

---

## 6. Files You Must Manually Add

| File / Folder | Exact Location | Purpose | Verification |
| --- | --- | --- | --- |
| Company policy documents (12 suggested PDFs/CSVs/MDs) | `c:\Users\harth\Downloads\resolveai\knowledge_base\` (currently only `refund-policy.md` exists; 11 fictional policies are seeded directly in PostgreSQL by `server/rag-service.ts`) | Upload extra policies via **Admin → Knowledge Base** or store locally for Python ChromaDB ingestion | Uploaded docs show `indexingStatus: indexed` and chunk count > 0 |
| Exported Colab ML artifacts | `c:\Users\harth\Downloads\resolveai\models\artifacts\{complaint_classifier,emotion_detector,priority_predictor,resolution_simulator,satisfaction_predictor}\metadata.json` (+ weights/tokenizers) | Transitions `/api/ai/models` from `pre_training_stub` to `trained_artifact` | Click **Refresh Artifacts** in **Admin → AI Models** |
| Real Kaggle CSVs | `c:\Users\harth\Downloads\resolveai\datasets\raw\` | Local baseline training / inspection | Files listed by `Get-ChildItem datasets\raw` |
| `resolveai-verified-feedback-v1.csv` | Upload to Colab for `08_phase4_feedback_retraining.ipynb` | Exported from **Admin → Learning & Jobs → Export Verified CSV** after human verification | CSV contains columns `text_masked` and `category` (notebook aligned in this session) |
| Firebase service account JSON (only if verifying Firebase tokens outside GCP/AI Studio) | Local secret path + `GOOGLE_APPLICATION_CREDENTIALS` env var | Needed by `src/lib/firebase-admin.ts` if Google Sign-In token verification runs locally | Google Sign-In succeeds without Firebase Admin credential errors |
| Local `datasets/raw` + `models/artifacts` on Google Drive | `My Drive/ResolveAI_Phase2/` *(note: notebooks use `ResolveAI_Phase2`, not `ResolveAI`)* | Persistent Colab workspace across GPU disconnects | `os.listdir('/content/drive/MyDrive/ResolveAI_Phase2')` |

---

## 7. Google Colab Notebooks You Must Execute (Phase 2 & Phase 4)

All 8 notebooks in `c:\Users\harth\Downloads\resolveai\notebooks\` parsed as valid JSON. Open https://colab.research.google.com/, upload from `notebooks\`, select `Runtime → Change runtime type → T4 GPU` (for GPU steps), and execute in order:

| Order | Notebook | Hardware | Important Manual Step |
| --- | --- | --- | --- |
| 1 | `01_dataset_preprocessing.ipynb` | CPU | Change `USE_PUBLIC_HF = False` to `USE_PUBLIC_HF = True` to load real Hugging Face datasets instead of the 600 synthetic test rows. Authorize Google Drive mount. |
| 2 | `02_complaint_classification.ipynb` | T4 GPU | Verify `torch.cuda.is_available()` prints `True`; save artifact to `MyDrive/ResolveAI_Phase2/artifacts/complaint_classifier/` |
| 3 | `03_emotion_detection.ipynb` | T4 GPU | Save artifact to `MyDrive/ResolveAI_Phase2/artifacts/emotion_detector/` |
| 4 | `04_priority_prediction.ipynb` | CPU/GPU | Save artifact to `MyDrive/ResolveAI_Phase2/artifacts/priority_predictor/` |
| 5 | `05_resolution_simulator.ipynb` | CPU | Save artifact to `MyDrive/ResolveAI_Phase2/artifacts/resolution_simulator/` |
| 6 | `06_satisfaction_prediction.ipynb` | CPU | Save artifact to `MyDrive/ResolveAI_Phase2/artifacts/satisfaction_predictor/` |
| 7 | `07_model_evaluation.ipynb` | CPU/GPU | Exports genuinely measured `MyDrive/ResolveAI_Phase2/evaluation_metrics.json` |
| 8 | `08_phase4_feedback_retraining.ipynb` | CPU | Upload `resolveai-verified-feedback-v1.csv` (exported from Admin Console); requires >= 20 verified rows across >= 2 categories |

- **GPU check cell inside Colab:**
  ```python
  import torch
  print("CUDA available:", torch.cuda.is_available())
  if torch.cuda.is_available():
      print("GPU:", torch.cuda.get_device_name(0))
  ```
- **Verification:** Download the exported folders from `MyDrive/ResolveAI_Phase2/artifacts/` into `c:\Users\harth\Downloads\resolveai\models\artifacts\`, and check `evaluation_metrics.json` contains real measured scores (not empty `[]`).

---

## 8. Models You Must Train or Download

| Model | Source | Local Folder | Status |
| --- | --- | --- | --- |
| `complaint_classifier` (mBERT 11-class) | Train via Notebook 02 | `models\artifacts\complaint_classifier\` | Not trained yet (returns `pre_training_stub`) |
| `emotion_detector` (mBERT 7-class) | Train via Notebook 03 | `models\artifacts\emotion_detector\` | Not trained yet |
| `priority_predictor` (XGBoost P1–P4) | Train via Notebook 04 | `models\artifacts\priority_predictor\` | Not trained yet |
| `resolution_simulator` (XGBoost) | Train via Notebook 05 | `models\artifacts\resolution_simulator\` | Not trained yet |
| `satisfaction_predictor` (XGBoost CSAT) | Train via Notebook 06 | `models\artifacts\satisfaction_predictor\` | Not trained yet |
| `paraphrase-multilingual-MiniLM-L12-v2` (optional Python ChromaDB) | Auto-downloaded from Hugging Face on first Python `ChromaKnowledgeStore` call | Hugging Face cache (`%USERPROFILE%\.cache\huggingface\`) | Not downloaded yet (Node app uses local 128-dim hashed vector fallback) |
| `faster-whisper` (`small`, `int8`, `cpu`) (optional Python voice service) | Auto-downloaded from Hugging Face on first Python `WhisperVoiceService.transcribe_bytes()` call | Hugging Face cache | Not downloaded yet (browser UI uses Web Speech API) |
| `llama3.2:3b` (optional offline LLM) | `ollama pull llama3.2:3b` | Ollama model store | Only if `LLM_PROVIDER=ollama` |

---

## 9. Database Configuration You Must Complete (Phase 1)

PostgreSQL is **not running** on this laptop yet. Choose **one** path:

### Path A — Quickest: Docker PostgreSQL container (`deployment/docker-compose.yml`)
1. Start **Docker Desktop** from Start Menu and wait until running.
2. In PowerShell:
   ```powershell
   Set-Location c:\Users\harth\Downloads\resolveai
   $env:POSTGRES_PASSWORD = "YOUR_STRONG_LOCAL_PASSWORD"
   docker compose -f deployment/docker-compose.yml up -d
   docker compose -f deployment/docker-compose.yml ps
   ```
   Expected output: `resolveai-postgres` status `Up` with `0.0.0.0:5432->5432/tcp`.
3. Uncomment `DATABASE_URL` in `.env`:
   ```env
   DATABASE_URL=postgresql://postgres:YOUR_STRONG_LOCAL_PASSWORD@localhost:5432/resolveai
   ```

### Path B — Native Windows PostgreSQL + pgAdmin
1. Install PostgreSQL from https://www.postgresql.org/download/windows/.
2. Open **pgAdmin 4** → connect to local server → right-click **Databases** → **Create → Database** → Name: `resolveai` → **Save**.
3. Uncomment `DATABASE_URL` in `.env`:
   ```env
   DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/resolveai
   ```

### Push all 30 tables via Drizzle ORM (replaces `alembic upgrade head`)
```powershell
Set-Location c:\Users\harth\Downloads\resolveai
npx drizzle-kit push --config=src/db/drizzle.config.ts
```
- Expected output: `[✓] Changes applied` creating 30 tables (16 Phase 1 + 4 Phase 2 + 5 Phase 3 + 5 Phase 4).
- Verification (if `psql` installed, or via Docker):
  ```powershell
  docker exec -it resolveai-postgres psql -U postgres -d resolveai -c "\dt"
  ```
  Expected output: 30 tables listed (`roles`, `users`, `tickets`, ..., `alert_cooldowns`).
- Note: Seed data (demo users, fictional KB policies, `sandbox_orders`, Phase 4 demo incidents/gaps) runs automatically inside `server.ts` on startup / first auth call.

---

## 10. Commands You Must Execute

### 10.1 Start the live full-stack ResolveAI app (root Node/Express + Vite + WebSockets on port 3000)
```powershell
Set-Location c:\Users\harth\Downloads\resolveai
npm run dev
```
- Expected output: `ResolveAI server listening on http://0.0.0.0:3000`
- Open:
  - App UI: http://localhost:3000
  - Health API: http://localhost:3000/api/health
  - Prometheus metrics: http://localhost:3000/metrics

### 10.2 Optional: Set up Python virtual environment for the FastAPI mirror (`backend/`)
Global Python already has `fastapi`, `uvicorn`, `scikit-learn`, `pytest`, `celery`, `prometheus_client`, etc., **but** is missing `xgboost`, `psycopg`, `langchain`, `langgraph`, `chromadb`, `rank-bm25`, `pypdf`, `python-docx`, `google-genai`, `openai`, `ollama`, `faster-whisper`, `redis`, `langdetect`, `matplotlib`, `seaborn`.
```powershell
Set-Location c:\Users\harth\Downloads\resolveai
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload --port 8000
```
- Expected output: `Uvicorn running on http://127.0.0.1:8000`
- API docs: http://localhost:8000/docs
- Metrics: http://localhost:8000/metrics

### 10.3 Optional: Docker Compose stacks (after starting Docker Desktop)
- **Lightweight laptop mode (16 GB RAM recommended — Postgres + App + Prometheus):**
  ```powershell
  Set-Location c:\Users\harth\Downloads\resolveai
  docker compose -f docker-compose.lightweight.yml up --build -d
  docker compose -f docker-compose.lightweight.yml ps
  ```
- **Full stack (adds Redis, ChromaDB, FastAPI backend, Celery worker/beat, Grafana):**
  ```powershell
  Set-Location c:\Users\harth\Downloads\resolveai
  docker compose up --build -d
  docker compose ps
  docker compose logs -f
  ```
- Ports in `docker-compose.yml`: App `http://localhost:3000`, FastAPI `http://localhost:8000`, ChromaDB `http://localhost:8001`, Prometheus `http://localhost:9090`, Grafana `http://localhost:3001` (note: Grafana is on `3001`, not `3000`).

### 10.4 Optional: Run RAG evaluation bank (while server is running on port 3000)
```powershell
Set-Location c:\Users\harth\Downloads\resolveai
python evaluation/evaluate_rag_agent.py
```

### 10.5 Optional: Initialize git properly inside `resolveai/` (recommended)
```powershell
Set-Location c:\Users\harth\Downloads\resolveai
git init
```
Verify `.gitignore` excludes `.env` before staging anything (`git status`).

---

## 11. Permissions You Must Grant

| Permission | Where / When | Verification |
| --- | --- | --- |
| **Microphone access** | Browser address bar → Site Settings → Microphone → **Allow** when opening **Customer Chat → Voice Studio** | Live waveform canvas reacts to your voice |
| **Windows Defender / Firewall** | Allow Node.js / Docker Desktop on private network if prompted | `http://localhost:3000` responds cleanly |
| **Google Drive OAuth authorization** | Inside Google Colab when running `drive.mount('/content/drive')` | Prints `Mounted at /content/drive` |
| **PowerShell script execution** (only if `Activate.ps1` is blocked) | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` | `.\.venv\Scripts\Activate.ps1` activates `(.venv)` prompt |
| **Docker Desktop WSL 2 access** | Docker Desktop → Settings → Resources → WSL Integration (`Ubuntu`) | `docker ps` succeeds without pipe error |
| **Firebase Authorized Domains** (only if deploying publicly) | Firebase Console → Authentication → Settings → Authorized domains | Google Sign-In popup completes without `auth/unauthorized-domain` |

---

## 12. Features That Are Incomplete, Stubbed, or Simulated

Be completely transparent during academic demos/viva:

1. **Email delivery for password reset (`server.ts`)**: No SMTP/Resend/SendGrid library is installed. `/api/auth/forgot-password` saves a token to PostgreSQL and returns `previewResetToken` in JSON when `ALLOW_DEMO_ACCOUNTS=true`.
2. **ML inference models (`models/artifacts/`)**: No trained Colab weights exist yet; both Node (`server/routes-ai.ts`) and Python (`backend/ml/inference_service.py`) honestly return `sourceMode: "pre_training_stub"` (with deterministic security overrides & policy guardrails active).
3. **Dense embeddings in live Node server**: `server/rag-service.ts` uses a **128-dim local hashed n-gram vector** + BM25 RRF fusion (not `sentence-transformers` or live ChromaDB). Multilingual `paraphrase-multilingual-MiniLM-L12-v2` + ChromaDB exists only in the optional Python mirror (`backend/rag/chroma_store.py`).
4. **Voice ASR/TTS in live web UI (`src/components/VoiceChatPanel.tsx`)**: Uses browser **Web Speech API** (`SpeechRecognition` / `speechSynthesis`), NOT backend `faster-whisper`. Availability and Telugu/Tamil/Hindi voice quality depend on browser/OS installed voices. `backend/voice/whisper_service.py` is standalone Python code not wired into `server.ts`.
5. **Python Celery tasks (`backend/worker/celery_app.py`)**: `incident_scan_task`, `knowledge_gap_scan_task`, and `feedback_sync_task` are placeholder stubs returning static `{"status": "completed"}` dicts (whereas the live Node app's DB-backed job runner in `server/phase4-services.ts` runs real SQL queries).
6. **Python FastAPI route parity (`backend/app/main.py`)**: Mounts `/api/ai/*`, `/api/rag/*`, `/api/health`, and `/metrics`, but does **not** mount auth, ticket CRUD, WebSockets, voice, proactive incidents, knowledge gaps, or feedback sync routes.
7. **Fictional seed data**: Seeded orders (`ORD-4821`, `ORD-5104`, `ORD-5290`, `ORD-4955`, `ORD-5011`), 11 KB policies, demo users, and initial Phase 4 incidents/gaps are explicitly flagged as fictional/demo records.
8. **Synthetic dataset scale**: No 1,000-customer / 5,000-order / 10,000-complaint bulk seed script exists yet (only `datasets/generate_synthetic_dataset.py` for ML CSV pipeline testing).
9. **Google Sign-In locally**: `src/lib/firebase-admin.ts` initializes `firebase-admin` using only `projectId` (no service account JSON on disk), so verifying Firebase ID tokens outside Google Cloud / AI Studio may fail unless `GOOGLE_APPLICATION_CREDENTIALS` is configured.
10. **Owner email hardcoded**: `server.ts` line 260 assigns `admin` role to a specific hardcoded `ownerEmail` on Google Sign-In. Review before publishing or multi-tenant use.
11. **Minor build/compose warnings**: `vite build` warns about `dist/assets/*.js` > 500 kB and `__dirname` in `vite.config.ts`; `docker compose` warns `version: "3.9"` is obsolete.

---

## 13. Tests You Must Perform Manually (Once PostgreSQL Is Running)

| Area | Manual Action | Expected Verification |
| --- | --- | --- |
| **Phase 1 — Auth & RBAC** | Open `http://localhost:3000`, register a customer, sign in, try demo workspaces (`Customer`, `Agent`, `Admin`) | Customer cannot access `/api/admin/*`; session persists across refresh with `JWT_SECRET` set |
| **Phase 1 — Password Reset** | Trigger Forgot Password | Returns `previewResetToken` (demo mode); reset endpoint accepts token and updates password hash |
| **Phase 1 — Tickets & WebSockets** | Create a ticket as Customer while Agent Portal is open in another tab | Ticket appears live in Agent Queue without refreshing |
| **Phase 2 — ML & Simulator** | In Agent Workbench, analyze a security ticket (`"account hacked"`) and test a policy-violating resolution (`"ask for password"`) | Priority overridden to `P1 Critical`; unsafe candidate blocked; marking `Worked`/`Failed` persists to `resolution_simulations` |
| **Phase 3 — Live Gemini LLM** | Chat in Customer Portal with rotated `GEMINI_API_KEY` | Verify response metadata reports `isLiveModel: true` (or explicit `errorNotice` if model/key is invalid) |
| **Phase 3 — RAG & Agent Scenarios** | Ask: `"Where is my order ORD-4821?"`, `"What is your refund policy?"`, `"I am extremely angry"`, `"I already tried that"`, `"Connect me to a human"`, `"My account was hacked"`, `"Do you provide international insurance?"` | Order lookup uses sandbox DB, policy answers include inline citations, anger updates emotion, repeated failure & human request & security & missing policy escalate cleanly |
| **Phase 3 — Admin KB Upload** | Upload a PDF/DOCX/CSV/MD policy in **Admin → Knowledge Base** | Text extracted, chunks created, searchable immediately via Hybrid RAG |
| **Phase 4 — Voice & 4 Languages** | Open Voice Studio, allow mic, speak in English, Telugu, Hindi, Tamil; test Play/Pause/Speed/Mute TTS | Live waveform moves, transcript editable, detected language badge updates, entities preserved on translate |
| **Phase 4 — Proactive Incidents** | In **Admin → Proactive Incidents**, run Scan and click **Approve & Notify** | Creates/updates anomaly cluster; deduplicates via cooldown; sends notifications only after admin approval |
| **Phase 4 — Knowledge Gaps** | Run Gap Scan, edit a draft, Approve, Publish & Reindex | Never auto-published before admin approval; becomes searchable after publish |
| **Phase 4 — Continuous Learning** | Sync Feedback, verify >= 1 row, click **Export Verified CSV** | Downloaded CSV has PII masked and opens cleanly in `notebooks/08_phase4_feedback_retraining.ipynb` |
| **Phase 4 — Observability & Docker** | Visit `http://localhost:3000/metrics`, run lightweight Docker Compose, check Prometheus (`:9090`) and Grafana (`:3001`) | Prometheus targets show `UP`; `/metrics` exposes `resolveai_http_requests_total` |
