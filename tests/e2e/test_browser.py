"""E2E テスト（Selenium・ヘッドレス Chrome）。デプロイワークフローの手順4で実行する。

  BASE_URL=http://xxxx.ap-northeast-1.elb.amazonaws.com pytest tests/e2e

ブラウザ → ALB → ECS タスク → DynamoDB の経路全体を確認する。
本番のデータストアにスコア（名前 E2E-xxxxxx・0 点）を書き込む。0 点はランキングに表示されず、TTL（30日）で削除される。
"""

import os
import uuid

import pytest
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

BASE_URL = os.getenv("BASE_URL")

# BASE_URL が設定されていなければ、このファイルのテストを全部スキップする。
pytestmark = pytest.mark.skipif(not BASE_URL, reason="BASE_URL が未設定")


# ヘッドレス Chrome を起動し、テスト終了後に終了する。
@pytest.fixture
def driver():
    options = webdriver.ChromeOptions()
    options.add_argument("--headless=new")  # GitHub Actions のランナーにはディスプレイがないため
    options.add_argument("--no-sandbox")  # コンテナ環境では Chrome のサンドボックスが使えないため無効化する
    options.add_argument("--window-size=1280,900")
    # 証明書なし(HTTP)のALBでも開けるよう、ChromeのHTTPS優先モードを無効化する。
    # 有効だとHTTPサイトの前に警告画面が挟まり、titleが空・要素が見つからない状態になる。
    # 独自ドメイン＋ACM証明書でHTTPS化したら不要。
    options.add_argument(
        "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2ForEngagedSites"
    )
    d = webdriver.Chrome(options=options)
    yield d
    d.quit()


def game_state(driver) -> str:
    return driver.execute_script("return window.breakout.state")


# ページを取得でき、タイトルが正しいこと。
def test_page_loads(driver):
    driver.get(BASE_URL)
    assert "AWS Breakout" in driver.title


# スペースキーでボールが発射され、状態が playing になること（JavaScript が動作している）。
def test_game_starts_with_space(driver):
    driver.get(BASE_URL)
    WebDriverWait(driver, 10).until(lambda d: game_state(d) == "ready")
    driver.find_element(By.TAG_NAME, "body").send_keys(Keys.SPACE)
    WebDriverWait(driver, 5).until(lambda d: game_state(d) in ("playing", "ready", "over"))
    assert game_state(driver) == "playing"


# ランキングを API（DynamoDB）から取得でき、エラー表示が出ないこと。
def test_ranking_loads(driver):
    driver.get(BASE_URL)
    WebDriverWait(driver, 10).until(
        lambda d: d.find_element(By.ID, "ranking").find_elements(By.TAG_NAME, "li")
        or d.find_element(By.ID, "ranking-status").text == "まだ記録がありません"
    )
    assert "読み込めません" not in driver.find_element(By.ID, "ranking-status").text


def test_submit_high_score(driver):
    """ゲームオーバー後に名前を入れて登録すると、DBに保存されて完了表示が出ること。"""
    driver.get(BASE_URL)
    WebDriverWait(driver, 10).until(lambda d: game_state(d) == "ready")
    # ゲーム中は登録欄が隠れていること（点数を確定する前に登録できてしまわないように）
    assert not driver.find_element(By.ID, "submit-form").is_displayed()
    driver.execute_script("window.breakout.endGame()")  # テスト用フック（window.breakout）で即座にゲームオーバーにする
    WebDriverWait(driver, 5).until(EC.visibility_of_element_located((By.ID, "submit-form")))
    name = f"E2E-{uuid.uuid4().hex[:6]}"  # 他のテスト実行と重複しない名前
    box = driver.find_element(By.ID, "player-name")
    box.clear()
    box.send_keys(name)
    driver.find_element(By.ID, "btn-submit").click()
    WebDriverWait(driver, 10).until(
        EC.text_to_be_present_in_element((By.ID, "submit-result"), f"登録しました！（{name}: 0点）")
    )
