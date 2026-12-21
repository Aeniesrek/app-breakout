"""ユニットテスト（クラウド不要）。データストアはアダプターのインメモリ実装を使う。"""

import pytest
from fastapi.testclient import TestClient
from hosting_kit.storage import MemoryStore

from app.main import MAX_SCORE, PARTITION, app, sort_key, store_dep


@pytest.fixture
def store():
    s = MemoryStore()
    app.dependency_overrides[store_dep] = lambda: s
    yield s
    app.dependency_overrides.clear()


@pytest.fixture
def client(store):
    return TestClient(app)


def test_health_does_not_need_storage():
    app.dependency_overrides.clear()
    res = TestClient(app).get("/health")
    assert res.status_code == 200 and res.json()["status"] == "ok"


def test_index_and_static(client):
    res = client.get("/")
    assert res.status_code == 200 and "AWS Breakout" in res.text
    assert client.get("/static/app.js").status_code == 200
    assert client.get("/static/style.css").status_code == 200


def test_ranking_is_highest_first(client):
    for name, score in [("A", 100), ("B", 300), ("C", 200)]:
        assert client.post("/api/scores", json={"name": name, "score": score}).status_code == 201
    assert [r["name"] for r in client.get("/api/scores").json()] == ["B", "C", "A"]


def test_add_returns_saved_entry(client):
    body = client.post("/api/scores", json={"name": "  HIRO  ", "score": 1230}).json()
    assert body["name"] == "HIRO" and body["score"] == 1230
    assert body["id"] and body["created_at"]


def test_ranking_limit_and_zero_excluded(client):
    client.post("/api/scores", json={"name": "E2E-x", "score": 0})
    for i in range(1, 16):
        client.post("/api/scores", json={"name": f"P{i}", "score": i})
    assert len(client.get("/api/scores?limit=3").json()) == 3
    assert len(client.get("/api/scores?limit=0").json()) == 1
    ranking = client.get("/api/scores?limit=9999").json()
    assert len(ranking) == 15 and all(r["score"] > 0 for r in ranking)


def test_reads_records_written_by_previous_version(client, store):
    # 旧リポジトリ（aws-app-template）が DynamoDB に書いた形式のデータを読めること
    legacy = {"id": "abc", "name": "OLD", "score": 4200, "created_at": "2026-12-20T05:00:00.000+00:00"}
    store.put(PARTITION, "0004200#2026-12-20T05:00:00.000+00:00#abc", legacy)
    client.post("/api/scores", json={"name": "NEW", "score": 900})
    assert [r["name"] for r in client.get("/api/scores").json()] == ["OLD", "NEW"]


def test_sort_key_matches_previous_format():
    assert sort_key(1230, "2026-12-21T00:00:00.000+00:00", "x") == "0001230#2026-12-21T00:00:00.000+00:00#x"


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "", "score": 10},
        {"name": "   ", "score": 10},
        {"name": "x" * 13, "score": 10},
        {"name": "bad\nname", "score": 10},  # 制御文字
        {"name": "HIRO", "score": -1},
        {"name": "HIRO", "score": MAX_SCORE + 1},
        {"name": "HIRO", "score": "abc"},
        {"name": "HIRO"},
    ],
)
def test_rejects_invalid_input(client, payload):
    assert client.post("/api/scores", json=payload).status_code == 422


class BrokenStore:
    def put(self, *a, **k):
        raise RuntimeError("datastore down")

    def query(self, *a, **k):
        raise RuntimeError("datastore down")


def test_storage_failure_returns_503():
    app.dependency_overrides[store_dep] = lambda: BrokenStore()
    try:
        c = TestClient(app)
        assert c.get("/api/scores").status_code == 503
        assert c.post("/api/scores", json={"name": "A", "score": 1}).status_code == 503
        assert c.get("/health").status_code == 200  # データストア障害でも /health は 200
    finally:
        app.dependency_overrides.clear()
