"""
ResolveAI Phase 3 — Hybrid Retriever (BM25 + Semantic Vector + Reciprocal Rank Fusion).
Includes role-based access scope filtering and insufficient-evidence detection.
"""
from __future__ import annotations

from typing import Dict, List, Optional


def allowed_scopes_for_role(role: str) -> List[str]:
    if role == "admin":
        return ["public", "customer", "agent", "admin"]
    if role == "agent":
        return ["public", "customer", "agent"]
    return ["public", "customer"]


def bm25_rank(query: str, documents: List[str]) -> List[float]:
    if not documents:
        return []
    from rank_bm25 import BM25Okapi

    tokenized = [doc.lower().split() for doc in documents]
    bm25 = BM25Okapi(tokenized)
    raw_scores = bm25.get_scores(query.lower().split())
    max_s = max(float(s) for s in raw_scores) if len(raw_scores) else 1.0
    denom = max_s if max_s > 0 else 1.0
    return [round(float(s) / denom, 4) for s in raw_scores]


def hybrid_rrf_merge(
    query: str,
    semantic_hits: List[Dict[str, object]],
    top_k: int = 5,
    min_score: float = 0.30,
) -> Dict[str, object]:
    if not semantic_hits:
        return {"hits": [], "insufficient_evidence": True, "top_score": 0.0}

    texts = [str(h.get("content", "")) for h in semantic_hits]
    bm25_scores = bm25_rank(query, texts)

    enriched = []
    for h, b_score in zip(semantic_hits, bm25_scores):
        s_score = float(h.get("semantic_score", 0.0))
        hybrid = round(min(1.0, 0.55 * s_score + 0.45 * b_score), 4)
        enriched.append({**h, "bm25_score": b_score, "score": hybrid})

    enriched.sort(key=lambda x: x["score"], reverse=True)
    selected = enriched[:top_k]
    top_score = float(selected[0]["score"]) if selected else 0.0
    return {
        "hits": selected,
        "insufficient_evidence": top_score < min_score,
        "top_score": top_score,
    }


def retrieve_with_scope(
    store,
    query: str,
    user_role: str = "customer",
    top_k: int = 5,
    category: Optional[str] = None,
) -> Dict[str, object]:
    scopes = allowed_scopes_for_role(user_role)
    where: Dict[str, object] = {"access_permissions": {"$in": scopes}}
    if category:
        where = {"$and": [where, {"category": category}]}
    sem_hits = store.query(query_text=query, top_k=max(top_k * 2, 8), where=where)
    return hybrid_rrf_merge(query=query, semantic_hits=sem_hits, top_k=top_k)
