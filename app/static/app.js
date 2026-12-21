// ブロック崩しの動き。ブラウザの中で動く JavaScript。
// ゲーム本体はすべてブラウザ内で完結し、サーバー（main.py）にはハイスコアの登録と読み出しだけを頼む。

// ---- 画面の部品 -------------------------------------------------------------
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d"); // 2D 描画コンテキスト
const scoreEl = document.getElementById("score");
const livesEl = document.getElementById("lives");
const levelEl = document.getElementById("level");
const statusEl = document.getElementById("status");
const form = document.getElementById("submit-form");
const nameInput = document.getElementById("player-name");
const submitBtn = document.getElementById("btn-submit");
const retryBtn = document.getElementById("btn-retry");
const resultEl = document.getElementById("submit-result");
const rankingEl = document.getElementById("ranking");
const rankingStatusEl = document.getElementById("ranking-status");

// ---- ゲームの設定（数字をいじると遊び心地が変わる） ----------------------------
const W = canvas.width; // 480
const H = canvas.height; // 360
const PADDLE = { w: 80, h: 10, y: H - 24, speed: 420 }; // バー（speed は 1秒あたりの移動量）
const BALL_R = 6; // ボールの半径
const BASE_BALL_SPEED = 260; // レベル1のボールの速さ（1秒あたり）
const BRICK = { rows: 5, cols: 8, h: 16, gap: 4, top: 40, side: 12 }; // ブロックの並べ方
const ROW_COLORS = ["#f87171", "#fb923c", "#facc15", "#4ade80", "#60a5fa"]; // 上の段から順の色
const START_LIVES = 3;

// ---- ゲームの状態 -----------------------------------------------------------
// state: "ready"（発射待ち）/ "playing"（プレイ中）/ "paused"（一時停止）/ "over"（ゲームオーバー）
let state = "ready";
let score = 0;
let lives = START_LIVES;
let level = 1;
let paddleX = (W - PADDLE.w) / 2; // バーの左端の位置
let ball = { x: 0, y: 0, vx: 0, vy: 0 }; // ボールの位置と速さ（vx, vy ＝ 横・縦の速さ）
let bricks = []; // ブロックの一覧
const keys = { left: false, right: false }; // 矢印キーを押しているか

// ブロックを並べ直す。上の段ほど点数が高い。
function buildBricks() {
  const w = (W - BRICK.side * 2 - BRICK.gap * (BRICK.cols - 1)) / BRICK.cols;
  bricks = [];
  for (let r = 0; r < BRICK.rows; r++) {
    for (let c = 0; c < BRICK.cols; c++) {
      bricks.push({
        x: BRICK.side + c * (w + BRICK.gap),
        y: BRICK.top + r * (BRICK.h + BRICK.gap),
        w,
        h: BRICK.h,
        alive: true,
        color: ROW_COLORS[r % ROW_COLORS.length],
        points: (BRICK.rows - r) * 10,
      });
    }
  }
}

// レベルに応じたボールの速さ（レベルが上がるごとに 15% 速くなる）。
function ballSpeed() {
  return BASE_BALL_SPEED * (1 + 0.15 * (level - 1));
}

// ボールをバーの上に戻して「発射待ち」にする。
function resetBall() {
  state = "ready";
  ball = { x: paddleX + PADDLE.w / 2, y: PADDLE.y - BALL_R - 1, vx: 0, vy: 0 };
  setStatus("スペースキー か クリック で発射");
}

// ボールを発射する。真上から左右30度の範囲でランダムな向きに飛ばす。
function launch() {
  const angle = ((Math.random() * 60 - 30) * Math.PI) / 180;
  ball.vx = ballSpeed() * Math.sin(angle);
  ball.vy = -ballSpeed() * Math.cos(angle);
  state = "playing";
  setStatus("");
}

// 最初から遊び直す。
function newGame() {
  score = 0;
  lives = START_LIVES;
  level = 1;
  buildBricks();
  form.hidden = true;
  resultEl.textContent = "";
  resetBall();
  updateHud();
}

function setStatus(text) {
  statusEl.textContent = text;
}

function updateHud() {
  scoreEl.textContent = score;
  livesEl.textContent = lives;
  levelEl.textContent = level;
}

// ゲームオーバー。ハイスコア登録欄を出す。
function gameOver() {
  state = "over";
  setStatus(`GAME OVER　SCORE ${score}`);
  form.hidden = false;
  submitBtn.disabled = false;
  nameInput.value = localStorage.getItem("breakout-name") || "";
  nameInput.focus();
}

// ---- 毎フレームの計算 --------------------------------------------------------
// dt ＝ 前のフレームからの経過秒数。速さ × 秒数 で「今回動く距離」を出す。
function update(dt) {
  // バーを動かす（キーボード）。画面の外には出さない。
  if (keys.left) paddleX -= PADDLE.speed * dt;
  if (keys.right) paddleX += PADDLE.speed * dt;
  paddleX = Math.max(0, Math.min(W - PADDLE.w, paddleX));

  // 発射待ちのあいだ、ボールはバーと一緒に動く。
  if (state === "ready") {
    ball.x = paddleX + PADDLE.w / 2;
    return;
  }
  if (state !== "playing") return;

  const prevX = ball.x;
  const prevY = ball.y;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // 左右と上の壁で跳ね返る。
  if (ball.x < BALL_R) {
    ball.x = BALL_R;
    ball.vx = Math.abs(ball.vx);
  } else if (ball.x > W - BALL_R) {
    ball.x = W - BALL_R;
    ball.vx = -Math.abs(ball.vx);
  }
  if (ball.y < BALL_R) {
    ball.y = BALL_R;
    ball.vy = Math.abs(ball.vy);
  }

  // 下に落ちたら残機を1つ減らす。0 になったらゲームオーバー。
  if (ball.y > H + BALL_R) {
    lives -= 1;
    updateHud();
    if (lives <= 0) gameOver();
    else resetBall();
    return;
  }

  // バーに当たったら跳ね返る。バーの端に当たるほど斜めに飛ぶ（最大60度）。
  if (
    ball.vy > 0 &&
    ball.y + BALL_R >= PADDLE.y &&
    ball.y - BALL_R <= PADDLE.y + PADDLE.h &&
    ball.x >= paddleX - BALL_R &&
    ball.x <= paddleX + PADDLE.w + BALL_R
  ) {
    const hit = (ball.x - (paddleX + PADDLE.w / 2)) / (PADDLE.w / 2); // -1（左端）〜 1（右端）
    const angle = (Math.max(-1, Math.min(1, hit)) * 60 * Math.PI) / 180;
    ball.vx = ballSpeed() * Math.sin(angle);
    ball.vy = -ballSpeed() * Math.cos(angle);
    ball.y = PADDLE.y - BALL_R;
  }

  // ブロックに当たったら壊して跳ね返る（1フレームに1個まで）。
  for (const b of bricks) {
    if (!b.alive) continue;
    // ボール（円）に一番近いブロック上の点との距離で、当たったかを判定する。
    const nearestX = Math.max(b.x, Math.min(ball.x, b.x + b.w));
    const nearestY = Math.max(b.y, Math.min(ball.y, b.y + b.h));
    if ((ball.x - nearestX) ** 2 + (ball.y - nearestY) ** 2 > BALL_R ** 2) continue;

    b.alive = false;
    score += b.points;
    updateHud();
    // 直前の位置がブロックの横側にあったなら横向きに、そうでなければ縦向きに跳ね返る。
    const cameFromSide = prevX < b.x - BALL_R || prevX > b.x + b.w + BALL_R;
    if (cameFromSide && !(prevY < b.y - BALL_R || prevY > b.y + b.h + BALL_R)) ball.vx = -ball.vx;
    else ball.vy = -ball.vy;
    break;
  }

  // 全部壊したら次のレベルへ（ボールが速くなる）。
  if (bricks.every((b) => !b.alive)) {
    level += 1;
    updateHud();
    buildBricks();
    resetBall();
    setStatus(`LEVEL ${level}！　スペースキー か クリック で発射`);
  }
}

// ---- 毎フレームの描画 --------------------------------------------------------
function draw() {
  ctx.clearRect(0, 0, W, H);
  for (const b of bricks) {
    if (!b.alive) continue;
    ctx.fillStyle = b.color;
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(paddleX, PADDLE.y, PADDLE.w, PADDLE.h);
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2);
  ctx.fillStyle = "#facc15";
  ctx.fill();
}

// requestAnimationFrame ＝ 画面の書き換えのたび（通常1秒に60回）に呼んでもらう仕組み。
let lastTime = performance.now();
function loop(now) {
  // 別のタブを見ていた後などに大きく飛ばないよう、1回で進める時間は最大 1/30 秒にする。
  const dt = Math.min((now - lastTime) / 1000, 1 / 30);
  lastTime = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}

// ---- 操作 -------------------------------------------------------------------
// スペース：発射 / P：一時停止。名前の入力中はゲームの操作として扱わない。
document.addEventListener("keydown", (e) => {
  if (e.target === nameInput) return;
  if (e.key === "ArrowLeft") keys.left = true;
  if (e.key === "ArrowRight") keys.right = true;
  if (e.key === " ") {
    e.preventDefault(); // スペースでページがスクロールしないように
    if (state === "ready") launch();
  }
  if (e.key === "p" || e.key === "P") {
    if (state === "playing") {
      state = "paused";
      setStatus("一時停止中（P で再開）");
    } else if (state === "paused") {
      state = "playing";
      setStatus("");
    }
  }
});
document.addEventListener("keyup", (e) => {
  if (e.key === "ArrowLeft") keys.left = false;
  if (e.key === "ArrowRight") keys.right = false;
});

// マウス・指の位置にバーの中心を合わせる。画面の表示サイズと canvas の大きさの違いを換算する。
function movePaddleTo(clientX) {
  const rect = canvas.getBoundingClientRect();
  const x = ((clientX - rect.left) / rect.width) * W;
  paddleX = Math.max(0, Math.min(W - PADDLE.w, x - PADDLE.w / 2));
}
canvas.addEventListener("mousemove", (e) => movePaddleTo(e.clientX));
canvas.addEventListener(
  "touchmove",
  (e) => {
    e.preventDefault(); // 指でなぞったときに画面がスクロールしないように
    movePaddleTo(e.touches[0].clientX);
  },
  { passive: false }
);
canvas.addEventListener("click", () => {
  if (state === "ready") launch();
});

retryBtn.addEventListener("click", newGame);

// ---- サーバーとのやりとり ------------------------------------------------------
// ハイスコアを登録する。成功したらランキングを読み直す。
form.addEventListener("submit", async (e) => {
  e.preventDefault(); // フォーム送信でページが再読み込みされないように
  const name = nameInput.value.trim();
  if (!name) return;
  submitBtn.disabled = true; // 二重登録を防ぐ
  resultEl.classList.remove("error");
  try {
    const res = await fetch("/api/scores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, score }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const saved = await res.json();
    localStorage.setItem("breakout-name", name); // 次回のために名前を覚えておく
    resultEl.textContent = `登録しました！（${saved.name}: ${saved.score}点）`;
    await loadRanking();
  } catch {
    submitBtn.disabled = false; // もう一度押せるように戻す
    resultEl.classList.add("error");
    resultEl.textContent = "登録できませんでした。時間をおいてもう一度お試しください。";
  }
});

// ランキングを取ってきて表示し直す。
async function loadRanking() {
  try {
    const res = await fetch("/api/scores?limit=10");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = await res.json();
    rankingStatusEl.textContent = items.length ? "" : "まだ記録がありません";
    rankingEl.replaceChildren(
      ...items.map((item) => {
        const li = document.createElement("li");
        // textContent は「ただの文字」として入れる。名前に <script> などが混ざっていても実行されない（安全対策）。
        li.textContent = `${item.name}　${item.score}点`;
        return li;
      })
    );
  } catch {
    rankingStatusEl.textContent = "ランキングを読み込めませんでした";
  }
}

// 画面の一番下に、動いているバージョン（コミットIDの先頭7文字）を出す。
async function showVersion() {
  try {
    const res = await fetch("/health");
    const body = await res.json();
    document.getElementById("version").textContent = `version: ${String(body.version).slice(0, 7)}`;
  } catch {
    /* 表示できなくてもゲームには影響しないので無視する */
  }
}

// E2E テスト（tests/e2e）用のフック。ゲームの状態の取得と、即時のゲームオーバーができる。
// プレイヤーが呼び出しても、現在のスコアで終了するだけなので影響はない。
window.breakout = {
  get state() {
    return state;
  },
  endGame() {
    lives = 0;
    updateHud();
    gameOver();
  },
};

// ---- 起動 -------------------------------------------------------------------
newGame();
loadRanking();
showVersion();
requestAnimationFrame(loop);
