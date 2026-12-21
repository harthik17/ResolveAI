"""
ResolveAI Phase 3 — Document Ingestion & Semantic Chunking Pipeline.
Supports PDF, DOCX, TXT, CSV, JSON, and Markdown with configurable 500-token chunks
and 75-token overlap, heading preservation, and SHA-256 deduplication.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List


@dataclass
class DocumentChunk:
    chunk_index: int
    page_number: int
    section: str
    content: str
    token_estimate: int
    content_hash: str
    metadata: Dict[str, object] = field(default_factory=dict)


def estimate_tokens(text: str) -> int:
    words = len(text.split())
    return max(1, int(round(words * 1.33)))


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def extract_text_from_file(file_path: Path) -> str:
    ext = file_path.suffix.lower()
    if ext == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(str(file_path))
        return "\f".join((page.extract_text() or "") for page in reader.pages)
    if ext == ".docx":
        import docx

        doc = docx.Document(str(file_path))
        return "\n".join(p.text for p in doc.paragraphs)
    if ext == ".json":
        data = json.loads(file_path.read_text(encoding="utf-8"))
        return json.dumps(data, indent=2)
    return file_path.read_text(encoding="utf-8", errors="ignore")


def chunk_document(
    raw_text: str,
    doc_id: str,
    doc_name: str,
    category: str,
    version: str = "1.0",
    access_permissions: str = "customer",
    chunk_size_tokens: int = 500,
    chunk_overlap_tokens: int = 75,
) -> List[DocumentChunk]:
    max_words = max(60, int(round(chunk_size_tokens / 1.33)))
    overlap_words = max(0, int(round(chunk_overlap_tokens / 1.33)))
    step = max(1, max_words - overlap_words)

    cleaned = re.sub(r"\r\n", "\n", raw_text).strip()
    pages = cleaned.split("\f")
    chunks: List[DocumentChunk] = []
    seen_hashes = set()

    for page_idx, page_text in enumerate(pages):
        page_num = page_idx + 1
        current_section = "Overview"
        buffer: List[str] = []

        def flush_buffer() -> None:
            joined = "\n".join(buffer).strip()
            buffer.clear()
            if not joined:
                return
            words = joined.split()
            for start in range(0, len(words), step):
                part = " ".join(words[start : start + max_words]).strip()
                if not part:
                    break
                content = f"[{current_section}] {part}" if current_section != "Overview" else part
                h = sha256_hex(f"{doc_id}::{current_section}::{content}")
                if h in seen_hashes:
                    continue
                seen_hashes.add(h)
                chunks.append(
                    DocumentChunk(
                        chunk_index=len(chunks),
                        page_number=page_num,
                        section=current_section,
                        content=content,
                        token_estimate=estimate_tokens(content),
                        content_hash=h,
                        metadata={
                            "document_id": doc_id,
                            "document_name": doc_name,
                            "page_number": page_num,
                            "section": current_section,
                            "category": category,
                            "version": version,
                            "access_permissions": access_permissions,
                        },
                    )
                )
                if start + max_words >= len(words):
                    break

        for line in page_text.splitlines():
            heading = re.match(r"^#{1,4}\s+(.+)$", line.strip())
            if heading:
                flush_buffer()
                current_section = heading.group(1).strip()[:100]
            elif line.strip():
                buffer.append(line.strip())
        flush_buffer()

    return chunks
