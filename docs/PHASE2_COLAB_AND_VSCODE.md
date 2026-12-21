# ResolveAI Phase 2 — Google Colab Training & VS Code Integration Guide

## Hardware Strategy (Windows Laptop · Intel Core i7 · 16 GB RAM)
- **Training (heavy GPU)**: Run notebooks `02`–`07` inside **Google Colab** using a free T4 GPU (`Runtime -> Change runtime type -> T4 GPU`).
- **Local Inference (CPU)**: Both the live Node/Express server (`server/routes-ai.ts`) and the FastAPI mirror (`backend/app/routers/ai.py`) use **lazy singleton caching** — models/metadata load once at startup or first call, never per request.
- **Estimated CPU RAM footprint**:
  - Model 1 (`complaint_classifier`, mBERT): ~700 MB FP32 / ~400 MB INT8 quantized
  - Model 2 (`emotion_detector`, mBERT): ~700 MB FP32 / ~400 MB INT8 quantized
  - Model 3 (`priority_predictor`, XGBoost + MiniLM): ~180 MB (embedding singleton shared with Model 4)
  - Model 4 (`resolution_simulator`, XGBoost): ~120 MB
  - Model 5 (`satisfaction_predictor`, XGBoost): ~80 MB
  - **Total concurrent footprint**: ~1.1–1.8 GB RAM (comfortable on 16 GB RAM with VS Code + PostgreSQL + browser open).

## Step-by-Step Google Colab Workflow
1. Open [Google Colab](https://colab.research.google.com/) and upload the 7 notebooks from `notebooks/`.
2. Enable GPU acceleration: `Runtime → Change runtime type → T4 GPU`.
3. Run `01_dataset_preprocessing.ipynb` first:
   - Mounts Google Drive (`/content/drive/MyDrive/ResolveAI_Phase2/`).
   - Downloads verified datasets listed in `datasets/DATASETS.md` (Bitext, GoEmotions, Banking77, Kaggle tickets) or uses `generate_synthetic_dataset.py` strictly for pipeline verification (`is_synthetic=True`).
   - Performs PII redaction, dedup, normalization, language ID, and leak-free grouped **70:15:15** splitting.
4. Run `02_complaint_classification.ipynb` (mBERT 11-class classifier with early stopping + checkpoints).
5. Run `03_emotion_detection.ipynb` (mBERT 7-class emotion detector + probability distributions).
6. Run `04_priority_prediction.ipynb` (XGBoost P1–P4 predictor + deterministic security rules).
7. Run `05_resolution_simulator.ipynb` (XGBoost candidate solution scoring + probability calibration + policy guardrails).
8. Run `06_satisfaction_prediction.ipynb` (XGBoost CSAT probability & dissatisfaction risk).
9. Run `07_model_evaluation.ipynb` to compare TF-IDF Logistic Regression / Random Forest baselines against mBERT & XGBoost, plot confusion matrices / ROC / PR / calibration curves, measure Brier score & latency, and export `evaluation_metrics.json`.
10. Download the exported `models/artifacts/` folders from Google Drive and place them in your local repo at:
    ```
    models/artifacts/complaint_classifier/metadata.json
    models/artifacts/emotion_detector/metadata.json
    models/artifacts/priority_predictor/metadata.json
    models/artifacts/resolution_simulator/metadata.json
    models/artifacts/satisfaction_predictor/metadata.json
    ```

## Step-by-Step VS Code Local Integration
1. Pull the project and open in VS Code.
2. **Database migration**: PostgreSQL tables (`emotion_events`, `resolution_simulations`, `model_metrics`, updated `ai_predictions`) are defined in `src/db/schema.ts`.
3. **Run Python baselines locally** (fast on Intel Core i7 CPU):
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\activate
   pip install -r backend/requirements.txt
   python datasets/generate_synthetic_dataset.py --rows 1200 --out datasets/synthetic_pipeline_test.csv
   python backend/ml/train_baselines.py --data datasets/synthetic_pipeline_test.csv --target category
   ```
4. **Run FastAPI tests**:
   ```powershell
   pytest backend/tests/test_ai_api.py -v
   ```
5. **Reload artifacts in Admin Portal**: Navigate to **Admin → AI Models** and click **Refresh Artifacts** (`POST /api/ai/models/reload`). Models transition from `Awaiting Colab training` to `Trained artifact ready`.

## Phase 3 Handoff Checklist (RAG + Autonomous Agent)
- `knowledge_documents` table stores policy docs ready for chunking & pgvector / FAISS indexing.
- `emotion_events` tracks real-time customer emotion trajectories for empathy-aware prompting.
- `resolution_simulations.actual_outcome` collects verified human feedback (`Worked` / `Failed`) to continuously calibrate Model 4 before autonomous execution.
- Deterministic policy & security guardrails remain outside the LLM so unsafe actions (password/CVV requests, unverified refunds) are always blocked.
