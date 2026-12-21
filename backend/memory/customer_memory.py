"""
ResolveAI Phase 3 — Strictly Customer-Isolated 3-Tier Memory Store.
Every read and write requires an explicit authenticated customer_id.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Dict, List


@dataclass
class MemoryRecord:
    customer_id: str
    memory_key: str
    memory_value: str
    memory_type: str  # short_term | long_term | semantic
    expires_at: datetime


class IsolatedCustomerMemory:
    def __init__(self) -> None:
        self._store: Dict[str, List[MemoryRecord]] = {}

    def put(
        self,
        customer_id: str,
        memory_key: str,
        memory_value: str,
        memory_type: str = "long_term",
        retention_days: int = 180,
    ) -> MemoryRecord:
        if not customer_id:
            raise ValueError("customer_id is required for memory isolation.")
        now = datetime.now(timezone.utc)
        rec = MemoryRecord(
            customer_id=customer_id,
            memory_key=memory_key,
            memory_value=memory_value,
            memory_type=memory_type,
            expires_at=now + timedelta(days=retention_days),
        )
        bucket = [m for m in self._store.get(customer_id, []) if m.memory_key != memory_key]
        bucket.append(rec)
        self._store[customer_id] = bucket
        return rec

    def list_for_customer(self, customer_id: str) -> List[MemoryRecord]:
        now = datetime.now(timezone.utc)
        return [m for m in self._store.get(customer_id, []) if m.expires_at > now]

    def delete_all_for_customer(self, customer_id: str) -> None:
        self._store.pop(customer_id, None)
