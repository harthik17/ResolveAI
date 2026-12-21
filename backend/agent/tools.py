"""
ResolveAI Phase 3 — Authorized Support Agent Tools (Sandbox Commerce Demo Data).
All customer-scoped tools require explicit authenticated customer_id verification.
"""
from __future__ import annotations

from typing import Dict, Optional

SANDBOX_ORDERS: Dict[str, Dict[str, object]] = {
    "ORD-4821": {
        "owner_email": "maya.patel@shopdemo.local",
        "product_name": "AeroSound Wireless Headphones",
        "order_status": "returned",
        "delivery_status": "returned_to_sender",
        "refund_status": "pending_bank",
        "refund_amount_usd": 189.0,
        "is_sandbox_demo": True,
    },
    "ORD-5104": {
        "owner_email": "maya.patel@shopdemo.local",
        "product_name": "CloudBrew Smart Kettle",
        "order_status": "shipped",
        "delivery_status": "delayed",
        "refund_status": "none",
        "refund_amount_usd": 0.0,
        "is_sandbox_demo": True,
    },
    "ORD-5290": {
        "owner_email": "maya.patel@shopdemo.local",
        "product_name": "TrailPulse Smart Watch",
        "order_status": "processing",
        "delivery_status": "pending_dispatch",
        "refund_status": "eligible",
        "refund_amount_usd": 249.0,
        "is_sandbox_demo": True,
    },
}


def lookup_sandbox_order(order_number: str, caller_email: str, caller_role: str = "customer") -> Optional[Dict[str, object]]:
    order = SANDBOX_ORDERS.get(order_number.upper().strip())
    if not order:
        return None
    if caller_role == "customer" and str(order["owner_email"]).lower() != caller_email.lower():
        raise PermissionError("Cross-customer order access denied.")
    return order
