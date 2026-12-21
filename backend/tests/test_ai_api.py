from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def test_health_phase4():
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["phase"] == "Phase 4"


def test_models_registry():
    res = client.get("/api/ai/models")
    assert res.status_code == 200
    body = res.json()
    assert len(body["models"]) == 5


def test_classify_security_and_priority_override():
    cls = client.post("/api/ai/classify", json={"text": "Unauthorized login alert on my account"})
    assert cls.status_code == 200
    assert cls.json()["category"] == "Security"

    pri = client.post(
        "/api/ai/priority",
        json={"text": "Unauthorized login alert", "category": "Security", "emotion": "worried"},
    )
    assert pri.status_code == 200
    assert pri.json()["priority"] == "P1 Critical"
    assert pri.json()["ruleOverrideApplied"] is True


def test_resolution_policy_guardrail():
    res = client.post(
        "/api/ai/resolution",
        json={
            "complaint_text": "Refund delayed",
            "category": "Refund",
            "candidates": [
                "Ask customer to share password to verify account",
                "Verify warehouse return scan and issue manual refund",
            ],
        },
    )
    assert res.status_code == 200
    evals = res.json()["evaluations"]
    assert evals[0]["policyAllowed"] is True
    assert any(not e["policyAllowed"] for e in evals)
