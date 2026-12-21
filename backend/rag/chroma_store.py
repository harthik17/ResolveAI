"""
ResolveAI Phase 3 — ChromaDB Persistent Vector Store with Multilingual Embeddings.
Uses sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2 by default
for CPU-friendly inference on Windows (Intel Core i7 / 16 GB RAM).
"""
from __future__ import annotations

import os
from typing import Dict, List, Optional

from backend.rag.ingestion import DocumentChunk


class ChromaKnowledgeStore:
    def __init__(
        self,
        persist_dir: Optional[str] = None,
        collection_name: str = "resolveai_kb",
        embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
    ) -> None:
        self.persist_dir = persist_dir or os.getenv("CHROMA_PERSIST_DIR", "./chroma_db")
        self.collection_name = collection_name
        self.embedding_model_name = embedding_model
        self._client = None
        self._collection = None
        self._embedder = None

    def _ensure_ready(self) -> None:
        if self._collection is not None:
            return
        import chromadb
        from sentence_transformers import SentenceTransformer

        self._client = chromadb.PersistentClient(path=self.persist_dir)
        self._collection = self._client.get_or_create_collection(
            name=self.collection_name,
            metadata={"hnsw:space": "cosine"},
        )
        self._embedder = SentenceTransformer(self.embedding_model_name)

    def upsert_chunks(self, chunks: List[DocumentChunk]) -> int:
        if not chunks:
            return 0
        self._ensure_ready()
        assert self._collection is not None and self._embedder is not None
        texts = [c.content for c in chunks]
        embeddings = self._embedder.encode(texts, normalize_embeddings=True).tolist()
        self._collection.upsert(
            ids=[c.content_hash for c in chunks],
            documents=texts,
            embeddings=embeddings,
            metadatas=[c.metadata for c in chunks],
        )
        return len(chunks)

    def query(
        self,
        query_text: str,
        top_k: int = 8,
        where: Optional[Dict[str, object]] = None,
    ) -> List[Dict[str, object]]:
        self._ensure_ready()
        assert self._collection is not None and self._embedder is not None
        q_emb = self._embedder.encode([query_text], normalize_embeddings=True).tolist()
        res = self._collection.query(
            query_embeddings=q_emb,
            n_results=top_k,
            where=where,
            include=["documents", "metadatas", "distances"],
        )
        docs = res.get("documents", [[]])[0]
        metas = res.get("metadatas", [[]])[0]
        dists = res.get("distances", [[]])[0]
        out: List[Dict[str, object]] = []
        for doc, meta, dist in zip(docs, metas, dists):
            sim = max(0.0, min(1.0, 1.0 - float(dist)))
            out.append({"content": doc, "metadata": meta, "semantic_score": round(sim, 4)})
        return out
