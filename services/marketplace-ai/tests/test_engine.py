from pathlib import Path
import json
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.pricing import PricingInput, calculate
from app.feed import FeedInput, process, vector
from app.batch import run

KEY = "test-key-" + "x" * 40
HEADERS = {"X-Service-Key": KEY}
SAMPLE = Path(__file__).resolve().parents[1] / "samples/catalog-v1.csv"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("MARKETSPHERE_SERVICE_KEY", KEY)
    return TestClient(app)


def test_health_and_ready(client):
    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200


def test_missing_key_configuration(client, monkeypatch):
    monkeypatch.delenv("MARKETSPHERE_SERVICE_KEY")
    assert client.get("/ready").status_code == 503
    assert client.post("/v1/pricing/quote", json={"subtotal_minor": 100}).status_code == 503


def test_reject_unauthorized(client):
    assert client.post("/v1/pricing/quote", json={"subtotal_minor": 100}).status_code == 401


def test_discount_and_commission(client):
    response = client.post("/v1/pricing/quote", headers=HEADERS, json={"subtotal_minor": 299800, "discount_bps": 1000, "commission_bps": 500})
    assert response.status_code == 200
    assert response.json() == {"currency": "INR", "subtotal_minor": 299800, "discount_minor": 29980, "total_minor": 269820, "commission_minor": 13491, "seller_net_minor": 256329}


def test_round_down():
    result = calculate(PricingInput(subtotal_minor=101, discount_bps=3333, commission_bps=500))
    assert (result.discount_minor, result.total_minor, result.commission_minor, result.seller_net_minor) == (33, 68, 3, 65)


@pytest.mark.parametrize("payload", [{"subtotal_minor": -1}, {"subtotal_minor": 100, "discount_bps": 10001}, {"subtotal_minor": 100.2}, {"subtotal_minor": 100, "total_minor": 1}])
def test_invalid_pricing(client, payload):
    assert client.post("/v1/pricing/quote", headers=HEADERS, json=payload).status_code == 422


def test_feed_normalizes_and_deduplicates(client):
    response = client.post("/v1/feeds/normalize", headers=HEADERS, json={"seller_id": "demo-seller", "csv_text": SAMPLE.read_text()})
    assert response.status_code == 200
    result = response.json()
    assert (result["accepted"], result["duplicates"], result["rejected"]) == (3, 1, 1)
    assert result["results"][0]["product"]["price_minor"] == 149900
    chunk = result["results"][0]["chunks"][0]
    assert len(chunk["features"]) == 384 and chunk["seller_id"] == "demo-seller"


def test_malformed_and_empty_feeds(client):
    for text in ("bad,header\n1,2", "sku,name,category,description,price_inr\n", 'sku,name,category,description,price_inr\n"unterminated'):
        assert client.post("/v1/feeds/normalize", headers=HEADERS, json={"seller_id": "s1", "csv_text": text}).status_code == 422


def test_partial_row_error():
    result = process(FeedInput(seller_id="s1", csv_text="sku,name,category,description,price_inr\nA,Product,C,D,1.999\nB,Product,C,D,1.25"))
    assert result["accepted"] == 1 and result["rejected"] == 1


def test_features_deterministic():
    assert vector("Bluetooth headphones") == vector("BLUETOOTH HEADPHONES")
    assert vector("headphones") != vector("backpack")


def test_resume_and_retry(tmp_path):
    out = tmp_path / "checkpoint.json"
    first = run(SAMPLE, out, "demo", 2)
    assert first["processed"] == 2 and not first["complete"]
    final = run(SAMPLE, out, "demo")
    assert final["complete"] and final["accepted"] == 3
    before = out.read_bytes()
    assert run(SAMPLE, out, "demo") == final and out.read_bytes() == before
    assert len(json.loads(before)["results"]) == 5
    with pytest.raises(ValueError):
        run(SAMPLE, out, "another-seller")


def test_source_revision_changes():
    first = process(FeedInput(seller_id="a", csv_text="sku,name,category,description,price_inr\nA,Product,C,Old,1.00"))
    second = process(FeedInput(seller_id="a", csv_text="sku,name,category,description,price_inr\nA,Product,C,New,1.00"))
    a = first["results"][0]["chunks"][0]
    b = second["results"][0]["chunks"][0]
    assert a["source_ref"] == b["source_ref"] and a["revision"] != b["revision"]
