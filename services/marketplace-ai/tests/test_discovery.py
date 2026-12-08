import asyncio
import json
import httpx
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.discovery import Question, select_sources, requests

KEY = "x" * 48
HEADERS = {"X-Service-Key": KEY}
BASE = "/v1/discovery"
CANDIDATES = [{"id":"a","name":"Headphones","category":"Electronics","popularity":2}, {"id":"b","name":"Backpack","category":"Travel","popularity":9}]
EVIDENCE = {"source_ref":"product:a","title":"Headphones","text":"Wireless Bluetooth headphones","scope":"PUBLIC"}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("MARKETSPHERE_SERVICE_KEY", KEY)
    monkeypatch.delenv("MARKETSPHERE_MODEL_ENABLED", raising=False)
    requests.clear()
    with TestClient(app) as c:
        yield c


def test_internal_auth(client):
    assert client.post(BASE+"/recommend",json={"candidates":[]}).status_code == 401


def test_cold_start(client):
    r=client.post(BASE+"/recommend",headers=HEADERS,json={"candidates":CANDIDATES}).json()
    assert r["strategy"] == "cold_start" and r["items"][0]["id"] == "b"


def test_personalized(client):
    r=client.post(BASE+"/recommend",headers=HEADERS,json={"candidates":CANDIDATES,"history":[{"category":"Electronics","kind":"purchase"}]}).json()
    assert r["items"][0]["id"] == "a" and r["items"][0]["reason"] == "category_affinity"


def test_empty_and_duplicate_candidates(client):
    for data, count in [([],0),([CANDIDATES[0]]*2,1)]:
        assert len(client.post(BASE+"/recommend",headers=HEADERS,json={"candidates":data}).json()["items"]) == count


def test_validation(client):
    assert client.post(BASE+"/recommend",headers=HEADERS,json={"candidates":CANDIDATES,"limit":0}).status_code == 422


def test_embeddings(client):
    result=client.post(BASE+"/embed",headers=HEADERS,json={"texts":["headphones","headphones"]}).json()
    assert len(result["vectors"][0]) == 384 and result["vectors"][0] == result["vectors"][1]


def test_grounded_answer(client):
    r=client.post(BASE+"/answer",headers=HEADERS,json={"query":"headphones","evidence":[EVIDENCE]}).json()
    assert r["mode"] == "deterministic_fallback" and r["sources"] == [EVIDENCE] and EVIDENCE["text"] in r["answer"]


def test_no_evidence(client):
    r=client.post(BASE+"/answer",headers=HEADERS,json={"query":"unknown","evidence":[]}).json()
    assert r["sources"] == [] and "No matching" in r["answer"]


@pytest.mark.parametrize("status,selection,expected", [(200,[0],[0]),(200,[99],None),(503,[],None)])
def test_model_contract(monkeypatch,status,selection,expected):
    monkeypatch.setenv("MARKETSPHERE_MODEL_URL","https://example.test/v1")
    monkeypatch.setenv("MARKETSPHERE_MODEL_NAME","fixture")
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req:httpx.Response(status,json={"choices":[{"message":{"content":json.dumps({"indices":selection})}}]}))) as c:
            return await select_sources(Question(query="headphones",evidence=[EVIDENCE]),c)
    assert asyncio.run(run())[0] == expected


def test_private_source_never_sent(monkeypatch):
    monkeypatch.setenv("MARKETSPHERE_MODEL_URL","https://example.test/v1")
    monkeypatch.setenv("MARKETSPHERE_MODEL_NAME","fixture")
    def reject(_):
        raise AssertionError("Private source sent to model")
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(reject)) as c:
            return await select_sources(Question(query="private",evidence=[{**EVIDENCE,"scope":"SELLER"}]),c)
    assert asyncio.run(run()) == (None,0)


def test_rate_limit(client):
    import time
    requests.extend([time.monotonic()]*120)
    assert client.post(BASE+"/embed",headers=HEADERS,json={"texts":["hello"]}).status_code == 429
