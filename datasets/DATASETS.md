# ResolveAI Phase 2 — Verified Public Datasets

Every dataset listed below was verified against its public Hugging Face or Kaggle repository page. No fabricated URLs or synthetic training scores are claimed as real-world results.

## 1. Bitext Customer Support LLM Chatbot Training Dataset
- **Repository**: Hugging Face — `https://huggingface.co/datasets/bitext/Bitext-customer-support-llm-chatbot-training-dataset`
- **License**: `cdla-sharing-1.0`
- **Target Models**: Model 1 (Complaint Classification), Phase 3 FAQ/RAG seeding
- **Expected Columns**: `instruction`, `response`, `category`, `intent`, `flags`
- **Download**:
  ```python
  from datasets import load_dataset
  ds = load_dataset("bitext/Bitext-customer-support-llm-chatbot-training-dataset")
  ```

## 2. GoEmotions (`google-research-datasets/go_emotions`)
- **Repository**: Hugging Face — `https://huggingface.co/datasets/google-research-datasets/go_emotions`
- **License**: `Apache-2.0`
- **Target Model**: Model 2 (Customer Emotion Detection — map 27 fine-grained emotions + neutral to ResolveAI's 7 emotions: `happy`, `angry`, `frustrated`, `sad`, `worried`, `neutral`, `confused`)
- **Expected Columns (`simplified` / `raw`)**: `text`, `id`, `labels`
- **Download**:
  ```python
  from datasets import load_dataset
  ds = load_dataset("google-research-datasets/go_emotions", "simplified")
  ```

## 3. CARER Emotion Dataset (`dair-ai/emotion`)
- **Repository**: Hugging Face — `https://huggingface.co/datasets/dair-ai/emotion`
- **License**: `other` (research and educational terms — verify license terms before commercial deployment)
- **Target Model**: Model 2 (auxiliary emotion evaluation & calibration)
- **Expected Columns**: `text`, `label` (`0`: sadness, `1`: joy, `2`: love, `3`: anger, `4`: fear, `5`: surprise)
- **Download**:
  ```python
  from datasets import load_dataset
  ds = load_dataset("dair-ai/emotion")
  ```

## 4. Banking77 (`PolyAI/banking77`)
- **Repository**: Hugging Face — `https://huggingface.co/datasets/PolyAI/banking77`
- **License**: `cc-by-4.0`
- **Target Model**: Model 1 (fine-grained payment, refund, card, and security/fraud complaint mapping)
- **Expected Columns**: `text`, `label` (77 intents)
- **Download**:
  ```python
  from datasets import load_dataset
  ds = load_dataset("PolyAI/banking77")
  ```

## 5. Customer Support on Twitter (`thoughtvector/customer-support-on-twitter`)
- **Repository**: Kaggle — `https://www.kaggle.com/datasets/thoughtvector/customer-support-on-twitter`
- **License**: `CC BY-NC-SA 4.0` (non-commercial)
- **Target Models**: Conversation-level emotion trajectory & multi-turn complaint modeling
- **Download**:
  ```bash
  kaggle datasets download -d thoughtvector/customer-support-on-twitter -p datasets/raw/ --unzip
  ```

## 6. Customer Support Ticket Dataset (`suraj520/customer-support-ticket-dataset`)
- **Repository**: Kaggle — `https://www.kaggle.com/datasets/suraj520/customer-support-ticket-dataset`
- **License**: `CC0: Public Domain`
- **Target Models**: Model 1, Model 3 (Priority Prediction), Model 4 (Resolution outcome text), Model 5 (CSAT Prediction)
- **File**: `customer_support_tickets.csv` (~8,470+ rows)
- **Expected Columns**: Ticket ID, Customer Name, Customer Email, Customer Age, Customer Gender, Product Purchased, Date of Purchase, Ticket Type, Ticket Subject, Ticket Description, Ticket Status, Resolution, Ticket Priority, Ticket Channel, First Response Time, Time to Resolution, Customer Satisfaction Rating (1–5)
- **Download**:
  ```bash
  kaggle datasets download -d suraj520/customer-support-ticket-dataset -p datasets/raw/ --unzip
  ```

## 7. Brazilian E-Commerce Public Dataset by Olist (`olistbr/brazilian-ecommerce`)
- **Repository**: Kaggle — `https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce`
- **License**: `CC BY-NC-SA 4.0` (non-commercial)
- **Target Models**: Model 3 (financial impact / late delivery signals), Model 5 (CSAT review score 1–5)
- **Key Files**: `olist_order_reviews_dataset.csv` (`review_score`), `olist_orders_dataset.csv`, `olist_order_payments_dataset.csv`
- **Download**:
  ```bash
  kaggle datasets download -d olistbr/brazilian-ecommerce -p datasets/raw/ --unzip
  ```

## Label Gap Notice & Real Data Collection
Public datasets do **not** provide paired counterfactual resolution attempts `(complaint, candidate_solution, resolved_bool)` for Model 4 (AI Resolution Simulator).

To address this transparently:
1. `datasets/generate_synthetic_dataset.py` produces a **clearly labelled synthetic dataset (`is_synthetic=True`)** strictly for testing the preprocessing, training, evaluation, and Colab export pipelines.
2. Inside the running ResolveAI app, every time an agent marks a simulated candidate solution **Worked** or **Failed** in the Agent Workbench, it writes a real labelled row (`actual_outcome = true/false`) to PostgreSQL `resolution_simulations`. Export those rows when volume grows to retrain Model 4 on genuine e-commerce outcomes.
