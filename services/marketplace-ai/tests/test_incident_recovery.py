import httpx
from fastapi.testclient import TestClient
from app.main import app
from app import discovery

KEY = "x" * 48
EVIDENCE = {"source_ref": "product:fixture", "title": "Headphones", "text": "Wireless headphones", "scope": "PUBLIC"}


def test_provider_outage_falls_back_after_two_attempts(monkeypatch):
    monkeypatch.setenv("MARKETSPHERE_SERVICE_KEY", KEY)
    monkeypatch.setenv("MARKETSPHERE_MODEL_ENABLED", "1")
    monkeypatch.setenv("MARKETSPHERE_MODEL_URL", "https://example.test/v1")
    monkeypatch.setenv("MARKETSPHERE_MODEL_NAME", "fixture")
    discovery.requests.clear()
    calls = []
    original = discovery.select_sources

    def unavailable(request):
        calls.append(request.url.path)
        return httpx.Response(503, json={"error": "unavailable"})

    async def simulated_provider(data, _client):
        async with httpx.AsyncClient(transport=httpx.MockTransport(unavailable)) as client:
            return await original(data, client)

    monkeypatch.setattr(discovery, "select_sources", simulated_provider)
    with TestClient(app) as client:
        response = client.post("/v1/discovery/answer", headers={"X-Service-Key": KEY}, json={"query": "headphones", "evidence": [EVIDENCE]})
    assert response.status_code == 200
    body = response.json()
    assert body["mode"] == "deterministic_fallback"
    assert body["sources"] == [EVIDENCE]
    assert body["tokens"] == 0
    assert len(calls) == 2


def test_provider_timeout_preserves_grounding(monkeypatch):
    monkeypatch.setenv("MARKETSPHERE_SERVICE_KEY", KEY)
    monkeypatch.setenv("MARKETSPHERE_MODEL_ENABLED", "1")
    discovery.requests.clear()

    async def timeout(*_):
        raise TimeoutError()

    monkeypatch.setattr(discovery, "select_sources", timeout)
    with TestClient(app) as client:
        response = client.post("/v1/discovery/answer", headers={"X-Service-Key": KEY}, json={"query": "headphones", "evidence": [EVIDENCE]})
    assert response.status_code == 200
    assert response.json()["mode"] == "deterministic_fallback"
    assert response.json()["sources"] == [EVIDENCE]
