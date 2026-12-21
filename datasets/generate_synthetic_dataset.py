"""
ResolveAI Phase 2 — Clearly Labelled Synthetic Dataset Generator (Pipeline Testing ONLY).

Every row includes `is_synthetic=True` so synthetic pipeline-test data is never
mistaken for real customer support outcomes or production benchmark metrics.
"""
from __future__ import annotations

import argparse
import os
import random
from datetime import datetime, timedelta
import pandas as pd

CATEGORIES = [
    "Payment", "Refund", "Delivery", "Product", "Account",
    "Cancellation", "Technical", "Returns", "Security", "General inquiry", "Others",
]
EMOTIONS = ["happy", "angry", "frustrated", "sad", "worried", "neutral", "confused"]
PRIORITIES = ["P1 Critical", "P2 High", "P3 Medium", "P4 Low"]

TEMPLATES = {
    "Payment": ("Charged twice for order {ord}", "I saw two identical charges of ${amt} on my card for order {ord}.", "angry"),
    "Refund": ("Refund still pending for order {ord}", "My return reached your warehouse 9 days ago but my ${amt} refund is missing.", "frustrated"),
    "Delivery": ("Package delayed beyond ETA ({ord})", "Tracking for order {ord} has been stuck for 5 days with no carrier scan.", "frustrated"),
    "Product": ("Defective item received in {ord}", "The product arrived with a cracked housing and missing gasket.", "sad"),
    "Account": ("Locked out of account after reset", "Password reset email link gives an expired token error.", "confused"),
    "Cancellation": ("Cancel duplicate order {ord}", "Please cancel my accidental duplicate order before it ships.", "worried"),
    "Technical": ("Promo code fails at checkout", "Checkout throws a 500 error in Safari when applying SAVE15.", "frustrated"),
    "Returns": ("Need prepaid return label ({ord})", "I would like to exchange size Medium for Large within 30 days.", "neutral"),
    "Security": ("Unauthorized login alert on account", "Someone signed in from another country and attempted a ${amt} order.", "worried"),
    "General inquiry": ("Question about express shipping cutoff", "What time is the daily cutoff for next-day delivery?", "neutral"),
    "Others": ("Quick note about order {ord}", "Thanks for the quick help last week with my gift wrap request.", "happy"),
}

CANDIDATE_ACTIONS = {
    "Payment": [
        ("Check payment gateway ledger and release duplicate pending authorization", 1),
        ("Ask customer to wait 30 days without checking ledger", 0),
    ],
    "Refund": [
        ("Verify warehouse return scan and issue manual refund to original payment method", 1),
        ("Close ticket without verifying return tracking", 0),
    ],
    "Delivery": [
        ("Open carrier trace and send updated delivery ETA within 24 hours", 1),
        ("Tell customer to call the warehouse directly", 0),
    ],
    "Security": [
        ("Lock account immediately, force password reset, enable 2FA, and escalate to fraud team", 1),
        ("Ignore alert and ask customer to share password", 0),
    ],
}


def generate_rows(n_rows: int = 1200, seed: int = 42) -> pd.DataFrame:
    rng = random.Random(seed)
    base_time = datetime(2026, 1, 1)
    records = []

    for i in range(n_rows):
        category = rng.choice(CATEGORIES)
        subj_tpl, desc_tpl, default_emo = TEMPLATES[category]
        order_id = f"ORD-{10000 + rng.randint(1, 8999)}"
        amt = rng.choice([24, 49, 79, 129, 249, 419])
        emotion = default_emo if rng.random() < 0.72 else rng.choice(EMOTIONS)
        waiting_h = round(rng.uniform(0.5, 120.0), 1)
        resp_min = round(rng.uniform(4.0, 240.0), 1)
        prev_complaints = rng.randint(0, 5)
        unresolved = rng.randint(0, 3)
        msg_count = rng.randint(1, 12)

        if category == "Security" or (category == "Payment" and amt >= 200):
            priority = "P1 Critical"
        elif emotion in {"angry", "frustrated"} and waiting_h > 48:
            priority = "P2 High"
        elif category in {"General inquiry", "Others"} and emotion in {"neutral", "happy"}:
            priority = "P4 Low"
        else:
            priority = rng.choice(["P2 High", "P3 Medium"])

        cand_list = CANDIDATE_ACTIONS.get(category, [
            ("Acknowledge issue clearly and apply verified support playbook", 1),
            ("Send generic boilerplate reply without order lookup", 0),
        ])
        proposed_solution, resolved_flag = rng.choice(cand_list)
        if prev_complaints >= 4 and rng.random() < 0.3:
            resolved_flag = 0

        csat_base = 4 if resolved_flag == 1 and emotion in {"happy", "neutral"} else 2
        if emotion == "angry" or waiting_h > 72:
            csat_base = max(1, csat_base - 1)
        csat_rating = min(5, max(1, csat_base + rng.choice([-1, 0, 1])))
        is_satisfied = int(csat_rating >= 4)

        records.append({
            "conversation_id": f"SYN-CONVO-{i // 2:05d}",
            "ticket_id": f"SYN-TKT-{i:05d}",
            "created_at": (base_time + timedelta(hours=i * 2)).isoformat(),
            "subject": subj_tpl.format(ord=order_id, amt=amt),
            "text": desc_tpl.format(ord=order_id, amt=amt),
            "category": category,
            "emotion": emotion,
            "priority": priority,
            "financial_impact_usd": float(amt),
            "waiting_hours": waiting_h,
            "response_time_minutes": resp_min,
            "previous_complaints": prev_complaints,
            "unresolved_tickets": unresolved,
            "message_count": msg_count,
            "proposed_solution": proposed_solution,
            "resolved_outcome": int(resolved_flag),
            "csat_rating": csat_rating,
            "is_satisfied": is_satisfied,
            "language": "en",
            "is_synthetic": True,
        })

    return pd.DataFrame(records)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate clearly labelled synthetic ResolveAI test dataset.")
    parser.add_argument("--rows", type=int, default=1200)
    parser.add_argument("--out", type=str, default="datasets/synthetic_pipeline_test.csv")
    args = parser.parse_args()

    df = generate_rows(n_rows=args.rows)
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    df.to_csv(args.out, index=False)
    print(f"Wrote {len(df)} SYNTHETIC pipeline-test rows (is_synthetic=True) to {args.out}")


if __name__ == "__main__":
    main()
