"""ブロック崩し（ブラウザで遊ぶ）＋ハイスコアランキング。

ゲームの処理はすべてブラウザ側（app/static/app.js）で行い、サーバーはスコアの保存と取得だけを担当する。
app-hosting-kit の約束事 5章の要件:
  - GET /health はデータストアに依存せず 200 を返す
  - データストアは hosting_kit.storage（ストレージアダプター）経由でのみ使う。boto3 などを直接呼ばない
  - ログは標準出力に出す。永続化が必要なデータはデータストアに置く（実行環境は毎晩削除される）

データ形式は旧リポジトリ（aws-app-template）と互換:
  pk = "SCORE"、sk = "<スコア7桁ゼロ埋め>#<created_at>#<id>"、属性 = id / name / score / created_at
  → 移行前に保存したハイスコアをそのまま読める。
注意: スコアはクライアントの自己申告で、改ざん対策はしていない（練習用アプリのため）。
"""

from __future__ import annotations

import logging
import os
import uuid
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from hosting_kit.storage import Store, get_store
from pydantic import BaseModel, Field, field_validator

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
log = logging.getLogger("app")

APP_NAME = os.getenv("APP_NAME", "local")
APP_VERSION = os.getenv("APP_VERSION", "local")
STATIC = Path(__file__).parent / "static"
PARTITION = "SCORE"  # スコアはすべてこのパーティションキーに格納する
MAX_SCORE = 9_999_999  # sk のゼロ埋め桁数（7桁）に収まる上限
MAX_NAME_LENGTH = 12

app = FastAPI(title=APP_NAME, version=APP_VERSION)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@lru_cache(maxsize=1)
def _store() -> Store:
    return get_store()


def store_dep() -> Store:
    return _store()


StoreDep = Annotated[Store, Depends(store_dep)]


class ScoreRequest(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_LENGTH)
    score: int = Field(ge=0, le=MAX_SCORE)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("名前を入力してください")
        if any(not ch.isprintable() for ch in v):
            raise ValueError("名前に使用できない文字（制御文字）が含まれています")
        return v


def sort_key(score: int, created_at: str, score_id: str) -> str:
    """sk を「ゼロ埋めスコア#作成日時#id」にする。降順の query がスコアの高い順（同点は新しい順）になる。"""
    return f"{score:07d}#{created_at}#{score_id}"


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC / "index.html")


@app.get("/health")
def health() -> dict:
    # データストアには接続しない（データストアの障害でタスクが異常と判定され再起動されるのを防ぐ）
    return {"status": "ok", "app": APP_NAME, "version": APP_VERSION}


@app.get("/api/scores")
def top_scores(store: StoreDep, limit: int = 10) -> list[dict]:
    """スコアの高い順に返す。0 点（E2E テストの書き込みを含む）はランキングに含めない。
    0 点は降順の末尾に並ぶため、limit 件を取得してから除外しても上位の欠けは生じない。"""
    limit = max(1, min(limit, 50))
    try:
        records = store.query(PARTITION, descending=True, limit=limit)
    except Exception as exc:
        log.exception("ハイスコアの取得に失敗しました")
        raise HTTPException(status_code=503, detail="ハイスコアを取得できませんでした") from exc
    return [{k: r.data[k] for k in ("id", "name", "score", "created_at")} for r in records if r.data["score"] > 0]


@app.post("/api/scores", status_code=201)
def add_score(req: ScoreRequest, store: StoreDep) -> dict:
    entry = {
        "id": uuid.uuid4().hex,
        "name": req.name,
        "score": req.score,
        "created_at": datetime.now(UTC).isoformat(timespec="milliseconds"),
    }
    try:
        store.put(PARTITION, sort_key(req.score, entry["created_at"], entry["id"]), entry)
    except Exception as exc:
        log.exception("ハイスコアの保存に失敗しました")
        raise HTTPException(status_code=503, detail="ハイスコアを保存できませんでした") from exc
    log.info("score added id=%s score=%d", entry["id"], req.score)
    return entry
