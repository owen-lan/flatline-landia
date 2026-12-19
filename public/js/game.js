import { api } from './api.js';
import { state, kes, showToast } from './state.js';
import { refreshBalance } from './wallet.js';

let inited = false;
let stream = null;
let soundEnabled = true;

const canvas = document.getElementById('ecgCanvas');
const ctx = canvas.getContext('2d');
const wrap = document.querySelector('.monitor-wrap');
const gridCanvas = document.createElement('canvas');
const gctx = gridCanvas.getContext('2d');

let W = 0, H = 0, DPR = 1;
let trace = new Float32Array(4);
let sweep = 0;
let heartTime = 0;
let respT = 0;
let lastRCount = -1;
let bpm = 72;
let aliveFactor = 1;
let qrsW = 1;
let dying = false;
let deathT = 0;
let deathStartBpm = 72;
let flatStarted = false;

let game = {
  phase: 'BOOT',
  round: null,
  startedAt: 0,
  bettingEndsAt: 0,
  crashPoint: null,
  serverSeed: null,
  offset: 0,
  history: [],
  multiplier: 1
};

let myBet = null;
let lastFrame = performance.now();

/* ---------- AUDIO ---------- */
let audioCtx = null;
let flatlineNode = null;
let flatlineGain = null;

function initAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
}

function playMonitorBeep() {
  if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
  const t = audioCtx.currentTime;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(1000, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.12, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0008, t + 0.09);
  o.connect(g).connect(audioCtx.destination);
  o.start(t); o.stop(t + 0.11);
}

function startFlatlineSound() {
  if (!soundEnabled || !audioCtx || flatlineNode) return;
  const t = audioCtx.currentTime;
  flatlineNode = audioCtx.createOscillator();
  flatlineGain = audioCtx.createGain();
  flatlineNode.type = 'sine';
  flatlineNode.frequency.setValueAtTime(1000, t);
  flatlineGain.gain.setValueAtTime(0.0001, t);
  flatlineGain.gain.linearRampToValueAtTime(0.14, t + 0.06);
  flatlineNode.connect(flatlineGain).connect(audioCtx.destination);
  flatlineNode.start(t);
}

function stopFlatlineSound() {
  if (!flatlineNode) return;
  try {
    const t = audioCtx.currentTime;
    flatlineGain.gain.cancelScheduledValues(t);
    flatlineGain.gain.setValueAtTime(flatlineGain.gain.value, t);
    flatlineGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
    flatlineNode.stop(t + 0.08);
  } catch {}
  flatlineNode = null;
  flatlineGain = null;
}

function playCashoutSound() {
  if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
  const now = audioCtx.currentTime;
  [660, 880, 1320].forEach((f, i) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.14, now + i * 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.14);
    o.connect(g).connect(audioCtx.destination);
    o.start(now + i * 0.06);
    o.stop(now + i * 0.06 + 0.16);
  });
}

/* ---------- CANVAS ---------- */
function drawGrid(w, h) {
  gctx.clearRect(0, 0, w, h);
  const bg = gctx.createRadialGradient(w * .5, h * .5, 10, w * .5, h * .5, Math.max(w, h) * .78);
  bg.addColorStop(0, '#082b3c');
  bg.addColorStop(.55, '#041824');
  bg.addColorStop(1, '#020c13');
  gctx.fillStyle = bg;
  gctx.fillRect(0, 0, w, h);

  const step = 26;
  gctx.lineWidth = 1;
  gctx.strokeStyle = 'rgba(45,226,255,0.055)';
  gctx.beginPath();
  for (let x = 0; x <= w; x += step) { gctx.moveTo(x, 0); gctx.lineTo(x, h); }
  for (let y = 0; y <= h; y += step) { gctx.moveTo(0, y); gctx.lineTo(w, y); }
  gctx.stroke();

  gctx.strokeStyle = 'rgba(45,226,255,0.12)';
  gctx.beginPath();
  for (let x = 0; x <= w; x += step * 4) { gctx.moveTo(x, 0); gctx.lineTo(x, h); }
  for (let y = 0; y <= h; y += step * 4) { gctx.moveTo(0, y); gctx.lineTo(w, y); }
  gctx.stroke();

  gctx.strokeStyle = 'rgba(45,226,255,0.09)';
  gctx.beginPath();
  gctx.moveTo(0, h * .56);
  gctx.lineTo(w, h * .56);
  gctx.stroke();
}

function computeAmp(hT, rT, alive, widen, rate) {
  const resp = Math.sin(rT * Math.PI * 2 * 0.24);
  const noise = (
    Math.sin(rT * 31.3) +
    0.5 * Math.sin(rT * 67.1) +
    0.3 * Math.sin(rT * 131.7)
  ) * 0.0045;

  if (alive <= 0.001) return noise * 0.18;

  const p = ((hT % 1) + 1) % 1;
  const r = Math.max(0.2, rate);
  const sig = (sec, w = 1) => Math.max(0.0008, sec * r * w);
  const g = (c, s, a) => a * Math.exp(-0.5 * Math.pow((p - c) / s, 2));

  let v = 0;
  v += g(0.130, sig(0.022), 0.13);
  v += g(0.235, sig(0.009, widen), -0.13);
  v += g(0.265, sig(0.017, widen), 1.00);
  v += g(0.300, sig(0.011, widen), -0.30);
  v += g(0.455, sig(0.050), 0.24);

  const wander = resp * 0.055;
  const ampMod = 1 + 0.07 * resp;

  return v * ampMod * alive + wander * alive + noise * (0.25 + 0.75 * alive);
}

function fillTrace() {
  if (!W) return;
  const n = Math.max(4, Math.floor(W) + 2);
  if (trace.length !== n) trace = new Float32Array(n);

  const rate = Math.max(0.5, bpm / 60);
  for (let x = 0; x < n; x++) {
    const back = 4.2 * (1 - Math.min(1, x / W));
    const hT = heartTime - rate * back;
    const rT = respT - back;
    trace[x] = computeAmp(hT, rT, aliveFactor, qrsW, rate);
  }
}

function resizeCanvas() {
  if (!wrap) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const nw = Math.max(220, Math.floor(rect.width));
  const nh = Math.max(170, Math.floor(rect.height));
  if (nw === W && nh === H) return;

  W = nw; H = nh;
  DPR = Math.min(2, window.devicePixelRatio || 1);

  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  gridCanvas.width = Math.round(W * DPR);
  gridCanvas.height = Math.round(H * DPR);
  gctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  drawGrid(W, H);
  fillTrace();
}

/* ---------- STATE HELPERS ---------- */
function adjustNow() {
  return Date.now() + (game.offset || 0);
}

function setServerNow(serverNow) {
  if (Number.isFinite(serverNow)) game.offset = serverNow - Date.now();
}

function resetECG() {
  stopFlatlineSound();
  heartTime = 0;
  respT = 0;
  sweep = 0;
  lastRCount = -1;
  bpm = 72;
  aliveFactor = 1;
  qrsW = 1;
  dying = false;
  deathT = 0;
  flatStarted = false;
  fillTrace();
}

function addFeed(name, text, win) {
  const box = document.getElementById('feedBox');
  if (!box) return;
  const item = document.createElement('div');
  item.className = 'feed-item ' + (win ? 'win' : 'loss');
  item.innerHTML = `<span>${name}</span><span>${text}</span>`;
  box.insertBefore(item, box.children[1] || null);
  while (box.children.length > 18) box.removeChild(box.lastChild);
}

function renderHistoryStrip() {
  const strip = document.getElementById('historyStrip');
  if (!strip) return;
  if (!game.history || game.history.length === 0) {
    strip.innerHTML = '<div class="pill">—</div>';
    return;
  }
  strip.innerHTML = game.history.slice(0, 10).map((h) => {
    const m = Number(h.crashPoint || 1);
    let cls = '';
    if (m < 2) cls = 'low';        // red
    else if (m >= 10) cls = 'high'; // maroon + star + glow
    // otherwise default = purple
    return `<div class="pill ${cls}">${m.toFixed(2)}x</div>`;
  }).join('');
}

/* ---------- SSE HANDLERS ---------- */
function handleBetting(data) {
  game.phase = 'BETTING';
  game.round = data.round;
  game.bettingEndsAt = data.round?.bettingEndsAt || data.bettingEndsAt;
  game.history = data.history || game.history;
  game.crashPoint = null;
  game.serverSeed = null;
  setServerNow(data.serverNow);
  myBet = null;

  resetECG();

  const multEl = document.getElementById('multiplierText');
  const statusEl = document.getElementById('statusText');
  multEl.textContent = '1.00x';
  multEl.classList.remove('dead');
  statusEl.classList.remove('dead');
  statusEl.textContent = 'PLACE YOUR BETS';

  document.getElementById('bpmText').textContent = '72 BPM';
  document.getElementById('bpmText').classList.remove('flat');
  document.getElementById('respLabel').textContent = 'RESP 16/min';

  const betBtn = document.getElementById('betBtn');
  const cashoutBtn = document.getElementById('cashoutBtn');
  betBtn.disabled = false;
  betBtn.textContent = 'PLACE BET';
  cashoutBtn.disabled = true;
  cashoutBtn.textContent = 'DEFIB / CASH OUT';

  document.getElementById('roundIdText').textContent = '#' + String(data.round?.id || 0).padStart(6, '0');
  document.getElementById('hashText').textContent = (data.round?.seedHash || '').slice(0, 24) + '...';
  document.getElementById('seedText').textContent = '';
  renderHistoryStrip();
}

function handleRunning(data) {
  game.phase = 'RUNNING';
  game.startedAt = data.startedAt;
  setServerNow(data.serverNow);

  document.getElementById('statusText').classList.remove('dead');
  document.getElementById('statusText').textContent = 'PULSE ACTIVE — STAY ALIVE';

  const betBtn = document.getElementById('betBtn');
  const cashoutBtn = document.getElementById('cashoutBtn');
  betBtn.disabled = true;
  betBtn.textContent = myBet ? `BET: ${kes(myBet.stakeCents)}` : 'ROUND LIVE';

  if (myBet && !myBet.cashedOut) {
    cashoutBtn.disabled = false;
    cashoutBtn.textContent = 'DEFIB / CASH OUT';
  } else {
    cashoutBtn.disabled = true;
    cashoutBtn.textContent = myBet ? 'CASHED OUT' : 'NO ACTIVE BET';
  }
}

function handleCrash(data) {
  game.phase = 'CRASHED';
  game.crashPoint = data.crashPoint;
  game.serverSeed = data.serverSeed;
  game.history = data.history || game.history;
  setServerNow(data.serverNow);

  dying = true;
  deathT = 0;
  deathStartBpm = bpm;
  flatStarted = false;
  aliveFactor = 1;
  qrsW = 1;

  const multEl = document.getElementById('multiplierText');
  const statusEl = document.getElementById('statusText');
  multEl.textContent = Number(data.crashPoint).toFixed(2) + 'x';
  multEl.classList.add('dead');
  statusEl.textContent = 'FLATLINE — ASYSTOLE';
  statusEl.classList.add('dead');
  document.getElementById('respLabel').textContent = 'RESP 0/min';

  document.getElementById('cashoutBtn').disabled = true;
  document.getElementById('cashoutBtn').textContent = 'FLATLINE';
  document.getElementById('betBtn').disabled = true;
  document.getElementById('seedText').innerHTML =
    `<b>Revealed Seed:</b> ${String(data.serverSeed || '').slice(0, 18)}...`;

  renderHistoryStrip();

  if (myBet && !myBet.cashedOut) {
    addFeed('YOU', `FLATLINED (-${kes(myBet.stakeCents)})`, false);
  }
  myBet = null;

  if (navigator.vibrate) {
    try { navigator.vibrate([140, 70, 160]); } catch {}
  }
}

async function handleState(snap) {
  if (!snap) return;
  setServerNow(snap.serverNow);
  game.history = snap.history || game.history;

  if (snap.phase === 'BETTING') {
    handleBetting(snap);
  } else if (snap.phase === 'RUNNING') {
    game.round = snap.round;
    handleRunning(snap);
    try {
      const mb = await api('/api/game/my-bet');
      if (mb.bet) {
        myBet = { ...mb.bet, cashedOut: false };
        document.getElementById('betBtn').textContent = `BET: ${kes(myBet.stakeCents)}`;
        document.getElementById('cashoutBtn').disabled = false;
      }
    } catch {}
  } else if (snap.phase === 'CRASHED') {
    game.round = snap.round;
    handleCrash(snap);
  }
}

export function startGameStream() {
  if (stream) return;
  stream = new EventSource('/api/game/stream', { withCredentials: true });

  stream.addEventListener('state', (e) => handleState(JSON.parse(e.data)));
  stream.addEventListener('betting', (e) => handleBetting(JSON.parse(e.data)));
  stream.addEventListener('running', (e) => handleRunning(JSON.parse(e.data)));
  stream.addEventListener('crash', (e) => handleCrash(JSON.parse(e.data)));

  stream.addEventListener('bet', (e) => {
    const d = JSON.parse(e.data);
    addFeed(d.username, `Bet ${kes(d.stakeCents)}`, true);
  });

  stream.addEventListener('fake_bet', (e) => {
    const d = JSON.parse(e.data);
    addFeed(d.name, `Bet KES ${d.stake}`, true);
  });

  stream.addEventListener('cashout', (e) => {
    const d = JSON.parse(e.data);
    addFeed(d.username, `Cashed ${Number(d.multiplier).toFixed(2)}x (+${kes(d.payoutCents)})`, true);

    if (state.user && d.username === state.user.username && myBet && !myBet.cashedOut) {
      myBet.cashedOut = true;
      document.getElementById('cashoutBtn').disabled = true;
      document.getElementById('cashoutBtn').textContent = `CASHED OUT @ ${Number(d.multiplier).toFixed(2)}x`;
      playCashoutSound();
      refreshBalance();
    }
  });

  stream.addEventListener('fake_cashout', (e) => {
    const d = JSON.parse(e.data);
    addFeed(d.name, `Cashed ${Number(d.multiplier).toFixed(2)}x (+KES ${(d.payoutCents / 100).toFixed(0)})`, true);
  });

  stream.onerror = () => {
    const statusEl = document.getElementById('statusText');
    if (statusEl) statusEl.textContent = 'RECONNECTING...';
  };
}

/* ---------- ECG UPDATE + RENDER ---------- */
function updateECG(dt) {
  if (game.phase === 'RUNNING') {
    const target = Math.min(188, 72 + 62 * (game.multiplier - 1));
    bpm += (target - bpm) * Math.min(1, dt * 3);
  } else if (game.phase === 'CRASHED') {
    if (dying) {
      deathT += dt;
      const p = Math.min(1, deathT / 0.95);
      aliveFactor = Math.pow(Math.max(0, 1 - p), 1.25);
      qrsW = 1 + p * 2.2;
      const target = Math.max(16, deathStartBpm * (1 - p * 0.85));
      bpm += (target - bpm) * Math.min(1, dt * 6);
      if (p >= 1) { aliveFactor = 0; bpm = 0; }
      if (deathT >= 0.25 && !flatStarted) {
        flatStarted = true;
        startFlatlineSound();
      }
    } else {
      bpm = 0;
      aliveFactor = 0;
    }
  } else if (game.phase === 'BETTING') {
    aliveFactor = 1;
    qrsW = 1;
    dying = false;
    deathT = 0;
    bpm = 72;
  }

  const hTprev = heartTime;
  const rTprev = respT;

  if (!(game.phase === 'CRASHED' && aliveFactor <= 0.001)) {
    const hrv = 1 + 0.03 * Math.sin(respT * Math.PI * 2 * 0.22);
    heartTime += (bpm / 60) * dt * hrv;
  }
  respT += dt;

  let speed = W / 4.2;
  if (game.phase === 'CRASHED') speed *= 3.8;

  const dist = speed * dt;
  const sweepPrev = sweep;
  sweep += dist;
  while (sweep >= W) sweep -= W;

  const rate = bpm / 60;
  const steps = Math.max(1, Math.ceil(dist));

  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    let pos = sweepPrev + dist * f;
    while (pos >= W) pos -= W;
    const hT = hTprev + (heartTime - hTprev) * f;
    const rT = rTprev + (respT - rTprev) * f;
    const amp = computeAmp(hT, rT, aliveFactor, qrsW, rate);
    const idx = Math.floor(pos);
    if (idx >= 0 && idx < trace.length) trace[idx] = amp;
  }

  if (game.phase !== 'CRASHED' && aliveFactor > 0.35) {
    const rc = Math.floor(heartTime - 0.265);
    if (rc > lastRCount) {
      lastRCount = rc;
      playMonitorBeep();
    }
  }

  const disp = (game.phase === 'CRASHED' && aliveFactor <= 0.02) ? 0 : Math.round(bpm);
  const bpmEl = document.getElementById('bpmText');
  bpmEl.textContent = disp + ' BPM';
  bpmEl.classList.toggle('flat', disp === 0);
}

function render() {
  if (!W || !H) return;

  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(gridCanvas, 0, 0, W, H);

  const midY = H * 0.56;
  const ampPx = H * 0.27;
  const gap = Math.max(8, Math.min(16, W * 0.014));

  ctx.beginPath();
  let pen = false;
  const step = 2;

  for (let x = 0; x <= W; x += step) {
    const d = (x - sweep + W) % W;
    if (d < gap) { pen = false; continue; }
    let idx = x | 0;
    if (idx >= trace.length) idx = trace.length - 1;
    const y = midY - trace[idx] * ampPx;
    if (!pen) { ctx.moveTo(x, y); pen = true; }
    else { ctx.lineTo(x, y); }
  }

  const red = game.phase === 'CRASHED';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.strokeStyle = red ? 'rgba(255,59,92,0.16)' : 'rgba(45,226,255,0.16)';
  ctx.lineWidth = 12;
  ctx.stroke();

  ctx.strokeStyle = red ? 'rgba(255,59,92,0.34)' : 'rgba(45,226,255,0.34)';
  ctx.lineWidth = 5.5;
  ctx.stroke();

  ctx.strokeStyle = red ? '#ff3b5c' : '#2de2ff';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  const sx = Math.floor(sweep);
  if (sx >= 0 && sx < trace.length) {
    const y = midY - trace[sx] * ampPx;
    ctx.beginPath();
    ctx.fillStyle = red ? 'rgba(255,130,150,.95)' : 'rgba(200,252,255,.95)';
    ctx.arc(sx, y, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  const beamX = sweep;
  const grd = ctx.createLinearGradient(beamX - 80, 0, beamX, 0);
  grd.addColorStop(0, 'rgba(45,226,255,0)');
  grd.addColorStop(1, red ? 'rgba(255,59,92,0.10)' : 'rgba(45,226,255,0.10)');
  ctx.fillStyle = grd;
  ctx.fillRect(beamX - 80, 0, 80, H);

  if (game.phase === 'CRASHED' && deathT < 0.45) {
    const a = 0.25 * (1 - deathT / 0.45);
    ctx.fillStyle = 'rgba(255,59,92,' + a.toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);
  }
}

/* ---------- LOOP ---------- */
function loop(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  if (game.phase === 'BETTING') {
    const remain = Math.max(0, (game.bettingEndsAt || 0) - adjustNow());
    const fill = document.getElementById('countdownFill');
    fill.style.width = (remain / 6000 * 100).toFixed(1) + '%';
    document.getElementById('statusText').textContent =
      remain > 0 ? `PLACE YOUR BETS · ${Math.ceil(remain / 1000)}s` : 'STARTING...';
  } else if (game.phase === 'RUNNING') {
    document.getElementById('countdownFill').style.width = '0%';
    const mult = Math.exp(0.15 * Math.max(0, (adjustNow() - game.startedAt) / 1000));
    game.multiplier = mult;
    document.getElementById('multiplierText').textContent = mult.toFixed(2) + 'x';

    if (myBet && !myBet.cashedOut) {
      const btn = document.getElementById('cashoutBtn');
      btn.disabled = false;
      btn.textContent = `DEFIB @ ${mult.toFixed(2)}x · ${kes(Math.floor(myBet.stakeCents * mult))}`;
    }
  }

  updateECG(dt);
  render();
  requestAnimationFrame(loop);
}

/* ---------- INIT ---------- */
export function initGame() {
  if (inited) return;
  inited = true;

  document.addEventListener('pointerdown', initAudio, { passive: true });
  document.addEventListener('game:resize', resizeCanvas);
  document.addEventListener('game:toggle-sound', () => {
    soundEnabled = !soundEnabled;
    document.getElementById('soundBtn').textContent = soundEnabled ? '🔊' : '🔇';
    if (!soundEnabled) stopFlatlineSound();
    else if (game.phase === 'CRASHED' && flatStarted) startFlatlineSound();
  });

  const ro = new ResizeObserver(() => resizeCanvas());
  if (wrap) ro.observe(wrap);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 300));
  resizeCanvas();

  document.querySelectorAll('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById('stakeInput');
      const newVal = Math.min(20000, Math.max(20, (parseFloat(inp.value) || 0) + parseFloat(btn.dataset.add)));
      inp.value = newVal;
    });
  });

  document.getElementById('halfBtn').addEventListener('click', () => {
    const inp = document.getElementById('stakeInput');
    inp.value = Math.max(20, Math.floor((parseFloat(inp.value) || 100) / 2));
  });

  document.getElementById('betBtn').addEventListener('click', async () => {
    initAudio();
    if (game.phase !== 'BETTING' || myBet) return;

    const stake = parseFloat(document.getElementById('stakeInput').value);
    const autoRaw = parseFloat(document.getElementById('autoCashInput').value);
    const autoCashout = Number.isFinite(autoRaw) && autoRaw > 1.05 ? autoRaw : null;

    if (!Number.isFinite(stake) || stake < 20) {
      showToast('Minimum bet is KES 20');
      return;
    }
    if (stake > 20000) {
      showToast('Maximum bet is KES 20,000');
      return;
    }

    const btn = document.getElementById('betBtn');
    btn.disabled = true;
    btn.textContent = 'PLACING...';

    try {
      const res = await api('/api/game/bet', {
        method: 'POST',
        body: { stake, autoCashout }
      });
      myBet = { betId: res.betId, stakeCents: res.stakeCents, cashedOut: false };
      btn.textContent = `BET: ${kes(res.stakeCents)}`;
      await refreshBalance();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'PLACE BET';
      showToast(e.message);
    }
  });

  document.getElementById('cashoutBtn').addEventListener('click', async () => {
    initAudio();
    if (!myBet || myBet.cashedOut) return;

    const btn = document.getElementById('cashoutBtn');
    btn.disabled = true;

    try {
      const res = await api('/api/game/cashout', { method: 'POST' });
      myBet.cashedOut = true;
      btn.textContent = `CASHED OUT @ ${Number(res.multiplier).toFixed(2)}x`;
      playCashoutSound();
      await refreshBalance();
    } catch (e) {
      showToast(e.message);
      if (myBet && !myBet.cashedOut) btn.disabled = false;
    }
  });

  requestAnimationFrame(loop);
}