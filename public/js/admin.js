/* ============================================================
   FLATLINE ADMIN DASHBOARD
   ============================================================ */

const state = {
  admin: null,
  csrf: '',
  activeTab: 'overview',
  refreshTimer: null,
  paymentsTab: 'deposits',
  paymentsFilter: 'pending',
  gameRefresh: null
};

let gameTabBuilt = false;

/* ---------- API ---------- */

async function api(path, options = {}) {
  const opts = { credentials: 'include', ...options, headers: { ...(options.headers || {}) } };
  if (opts.body && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const method = (opts.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    opts.headers['X-CSRF-Token'] = state.csrf || '';
  }
  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    if (res.status === 401) document.dispatchEvent(new CustomEvent('admin:expired'));
    throw err;
  }
  return data;
}

/* ---------- FORMATTERS ---------- */

function fmtKes(cents) {
  return 'KES ' + (Number(cents || 0) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });
}
function fmtDate(ts) { return ts ? new Date(ts).toLocaleString() : '—'; }
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

let toastTimer = null;
function toast(msg, isError) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.style.background = isError ? '#3b0a1a' : '#0b2c3b';
  el.style.borderColor = isError ? 'rgba(255,59,92,.5)' : 'rgba(45,226,255,.45)';
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------- AUTH ---------- */

function showLogin() {
  document.getElementById('appView').hidden = true;
  document.getElementById('loginView').hidden = false;
  if (state.refreshTimer) clearInterval(state.refreshTimer);
  if (state.gameRefresh) clearInterval(state.gameRefresh);
  state.refreshTimer = null;
  state.gameRefresh = null;
}

function showApp() {
  document.getElementById('loginView').hidden = true;
  document.getElementById('appView').hidden = false;
  document.getElementById('adminUsername').textContent = state.admin.username;
  document.getElementById('adminRole').textContent = state.admin.role;
  switchTab('overview');
}

/* ---------- TABS ---------- */

function switchTab(name) {
  state.activeTab = name;
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + name; });
  document.querySelectorAll('nav.tabs button[data-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === name);
  });

  if (state.refreshTimer) { clearInterval(state.refreshTimer); state.refreshTimer = null; }
  if (state.gameRefresh) { clearInterval(state.gameRefresh); state.gameRefresh = null; }

  if (name === 'overview') loadOverview();
  if (name === 'payments') loadPayments();
  if (name === 'game') { loadGame(); state.gameRefresh = setInterval(loadGame, 1000); }
  if (name === 'users') loadUsers();
  if (name === 'broadcast') loadBroadcast();
  if (name === 'audit') loadAudit();

  state.refreshTimer = setInterval(() => {
    if (name === 'overview') loadOverview();
    if (name === 'payments') refreshPaymentsTable();
    if (name === 'audit') loadAudit();
  }, 4000);
}

/* ---------- OVERVIEW ---------- */

async function loadOverview() {
  const el = document.getElementById('tab-overview');
  try {
    const d = await api('/api/admin/overview');
    const gs = d.gameState || {};

    el.innerHTML = `
      <h2>Overview</h2>
      <div class="cards">
        <div class="stat-card"><div class="stat-label">Total Users</div><div class="stat-val">${d.users}</div></div>
        <div class="stat-card"><div class="stat-label">Deposits (completed)</div><div class="stat-val green">${fmtKes(d.deposits.totalCents)}</div></div>
        <div class="stat-card"><div class="stat-label">Withdrawals (completed)</div><div class="stat-val red">${fmtKes(d.withdrawals.totalCents)}</div></div>
        <div class="stat-card"><div class="stat-label">Pending Deposits</div><div class="stat-val amber">${d.pending.deposits}</div></div>
        <div class="stat-card"><div class="stat-label">Pending Withdrawals</div><div class="stat-val amber">${d.pending.withdrawals}</div></div>
        <div class="stat-card"><div class="stat-label">Game Staked</div><div class="stat-val">${fmtKes(d.game.totalStakedCents)}</div></div>
        <div class="stat-card"><div class="stat-label">Game Payouts</div><div class="stat-val">${fmtKes(d.game.totalPayoutCents)}</div></div>
        <div class="stat-card"><div class="stat-label">House P/L</div><div class="stat-val ${d.game.housePL >= 0 ? 'green' : 'red'}">${fmtKes(d.game.housePL)}</div></div>
      </div>

      <h3>Game State</h3>
      <div class="gc-card">
        <div class="gc-state">
          <div class="gc-row"><span>Phase</span><b class="${gs.phase === 'CRASHED' ? 'dead' : (gs.phase === 'PAUSED' ? 'amber' : '')}">${esc(gs.phase || '—')}</b></div>
          <div class="gc-row"><span>Mode</span><b class="${gs.adminMode === 'manual' ? 'amber' : ''}">${esc(gs.adminMode || '—')}</b></div>
          <div class="gc-row"><span>Multiplier</span><b>${Number(gs.multiplier || 1).toFixed(2)}x</b></div>
          <div class="gc-row"><span>Queued Forced Crashes</span><b class="amber">${(gs.forcedQueue || []).length}</b></div>
          <div class="gc-row"><span>Active Players / Bots</span><b>${gs.activePlayers ?? 0} real / ${gs.fakeBotsCount ?? 0} fake</b></div>
        </div>
      </div>

      <h3>Recent Transactions</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>User</th><th>Type</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>
            ${(d.recentTx || []).map((t) => `<tr>
              <td>${fmtDate(t.created_at)}</td>
              <td>${esc(t.username)}</td>
              <td>${esc(t.type)}</td>
              <td>${esc(t.method || '-')}</td>
              <td class="${t.direction === 'credit' ? 'amt-in' : 'amt-out'}">${t.direction === 'credit' ? '+' : '-'}${fmtKes(t.amount_cents)}</td>
              <td><span class="status status-${esc(t.status)}">${esc(t.status)}</span></td>
            </tr>`).join('') || '<tr><td colspan="6" class="empty">No transactions</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

/* ---------- PAYMENTS ---------- */

function loadPayments() {
  const el = document.getElementById('tab-payments');
  el.innerHTML = `
    <h2>Payments</h2>
    <div class="payment-tabs">
      <button data-ptab="deposits" class="${state.paymentsTab === 'deposits' ? 'active' : ''}">Deposits</button>
      <button data-ptab="withdrawals" class="${state.paymentsTab === 'withdrawals' ? 'active' : ''}">Withdrawals</button>
    </div>
    <div class="payment-tabs">
      ${['pending', 'completed', 'failed', 'all'].map((f) =>
        `<button data-pfilter="${f}" class="${state.paymentsFilter === f ? 'active' : ''}">${f[0].toUpperCase() + f.slice(1)}</button>`
      ).join('')}
    </div>
    <div id="paymentsTable"></div>
  `;

  el.querySelectorAll('[data-ptab]').forEach((b) => {
    b.addEventListener('click', () => { state.paymentsTab = b.dataset.ptab; loadPayments(); });
  });
  el.querySelectorAll('[data-pfilter]').forEach((b) => {
    b.addEventListener('click', () => { state.paymentsFilter = b.dataset.pfilter; loadPayments(); });
  });

  refreshPaymentsTable();
}

async function refreshPaymentsTable() {
  const box = document.getElementById('paymentsTable');
  if (!box) return;

  try {
    if (state.paymentsTab === 'deposits') {
      const d = await api(`/api/admin/deposits?status=${state.paymentsFilter}`);
      const rows = d.deposits || [];
      box.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>User</th><th>Amount</th><th>Method</th><th>Status</th><th>ID</th><th>Actions</th></tr></thead>
        <tbody>${rows.map((x) => `
          <tr>
            <td>${fmtDate(x.created_at)}</td>
            <td>${esc(x.username)}</td>
            <td class="amt-in">${fmtKes(x.amount_cents)}</td>
            <td>${esc(x.method)}</td>
            <td><span class="status status-${esc(x.status)}">${esc(x.status)}</span></td>
            <td class="mono">${esc(x.id)}</td>
            <td class="actions-cell">${x.status === 'pending' ? `
              <button class="btn btn-secondary tiny" data-action="dep-approve" data-id="${esc(x.id)}">Approve</button>
              <button class="btn btn-danger tiny" data-action="dep-reject" data-id="${esc(x.id)}">Reject</button>
            ` : '—'}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="empty">No deposits</td></tr>'}
        </tbody>
      </table></div>`;
    } else {
      const d = await api(`/api/admin/withdrawals?status=${state.paymentsFilter}`);
      const rows = d.withdrawals || [];
      box.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>User</th><th>Amount</th><th>Method</th><th>Destination</th><th>Status</th><th>ID</th><th>Actions</th></tr></thead>
        <tbody>${rows.map((x) => `
          <tr>
            <td>${fmtDate(x.created_at)}</td>
            <td>${esc(x.username)}</td>
            <td class="amt-out">${fmtKes(x.amount_cents)}</td>
            <td>${esc(x.method)}</td>
            <td class="mono">${esc(x.destination)}</td>
            <td><span class="status status-${esc(x.status)}">${esc(x.status)}</span></td>
            <td class="mono">${esc(x.id)}</td>
            <td class="actions-cell">${x.status === 'pending' ? `
              <button class="btn btn-secondary tiny" data-action="wd-approve" data-id="${esc(x.id)}">Approve</button>
              <button class="btn btn-danger tiny" data-action="wd-reject" data-id="${esc(x.id)}">Reject</button>
            ` : '—'}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">No withdrawals</td></tr>'}
        </tbody>
      </table></div>`;
    }
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }

  box.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      btn.disabled = true;
      try {
        if (action === 'dep-approve') {
          await api(`/api/admin/deposits/${id}/approve`, { method: 'POST' });
          toast('Deposit approved');
        } else if (action === 'dep-reject') {
          const reason = prompt('Reason for rejection:', 'Rejected by admin') || 'Rejected by admin';
          await api(`/api/admin/deposits/${id}/reject`, { method: 'POST', body: { reason } });
          toast('Deposit rejected');
        } else if (action === 'wd-approve') {
          await api(`/api/admin/withdrawals/${id}/approve`, { method: 'POST' });
          toast('Withdrawal approved');
        } else if (action === 'wd-reject') {
          const reason = prompt('Reason for rejection:', 'Rejected by admin') || 'Rejected by admin';
          await api(`/api/admin/withdrawals/${id}/reject`, { method: 'POST', body: { reason } });
          toast('Withdrawal rejected');
        }
        await refreshPaymentsTable();
        updateBadge();
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false;
      }
    });
  });
}

async function updateBadge() {
  try {
    const d = await api('/api/admin/overview');
    const total = d.pending.deposits + d.pending.withdrawals;
    const badge = document.getElementById('payBadge');
    if (total > 0) { badge.hidden = false; badge.textContent = total; }
    else { badge.hidden = true; }
  } catch {}
}

/* ---------- GAME CONTROL (fixed — input preserved) ---------- */

function buildGameTab(el) {
  el.innerHTML = `
    <h2>Game Control</h2>
    <div class="game-panel">
      <div class="gc-card">
        <h4>Live State</h4>
        <div class="gc-state">
          <div class="gc-row"><span>Phase</span><b id="gcPhase">—</b></div>
          <div class="gc-row"><span>Round ID</span><b id="gcRoundId">—</b></div>
          <div class="gc-row"><span>Multiplier</span><b id="gcMult">—</b></div>
          <div class="gc-row"><span>Crash Point</span><b id="gcCrashPt">—</b></div>
          <div class="gc-row"><span>Forced?</span><b id="gcForced">—</b></div>
          <div class="gc-row"><span>Paused</span><b id="gcPaused">—</b></div>
          <div class="gc-row"><span>Active Players / Bots</span><b id="gcActive">—</b></div>
        </div>
      </div>

      <div class="gc-card">
        <h4>Mode</h4>
        <div class="mode-toggle">
          <button data-mode="auto" id="gcModeAuto">AUTO (Provably Fair)</button>
          <button data-mode="manual" id="gcModeManual">MANUAL (Admin)</button>
        </div>
        <p style="font-size:11px;color:var(--muted);margin-top:8px;line-height:1.45;">
          AUTO: every round uses the provably fair seed.<br>
          MANUAL: admin controls crash points via queue or force-crash buttons.
        </p>
      </div>
    </div>

    <div class="game-panel">
      <div class="gc-card">
        <h4>Force Crash Current Round</h4>
        <div class="field">
          <label>Crash when multiplier reaches (x)</label>
          <input id="forceAtInput" type="number" value="2.15" step="0.05" min="1.01" max="500" inputmode="decimal" />
        </div>
        <div class="btn-row">
          <button id="forceAtBtn" class="btn btn-amber">CRASH AT X</button>
          <button id="crashNowBtn" class="btn btn-danger">CRASH NOW</button>
        </div>
        <p style="font-size:11px;color:var(--muted);margin-top:8px;line-height:1.45;">
          If a round is running, "CRASH AT X" sets the crash point to X (if current mult &lt; X) or crashes immediately.
          If betting is open, it queues X for the next round.
        </p>
      </div>

      <div class="gc-card">
        <h4>Forced Queue (next rounds)</h4>
        <div class="queue-list" id="gcQueueList"></div>
        <div class="btn-row">
          <button id="queueBtn" class="btn btn-primary">Queue Forced Crash</button>
          <button id="clearQueueBtn" class="btn btn-ghost">Clear Queue</button>
        </div>
        <p style="font-size:11px;color:var(--muted);margin-top:8px;">
          Queued values are used in order for upcoming rounds, then rounds return to auto.
        </p>
      </div>
    </div>

    <div class="gc-card" style="margin-bottom:14px;">
      <h4>Pause / Resume</h4>
      <div class="btn-row">
        <button id="pauseBtn" class="btn btn-ghost">Pause After Current Round</button>
        <button id="resumeBtn" class="btn btn-secondary">Resume</button>
      </div>
      <p style="font-size:11px;color:var(--muted);margin-top:8px;">
        Pause takes effect after the current round crashes. Resume starts a new round.
      </p>
    </div>

    <h3>Recent Rounds</h3>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Round UID</th><th>Crash Point</th><th>Forced?</th><th>Ended</th></tr></thead>
        <tbody id="gcRecentRounds"></tbody>
      </table>
    </div>
  `;

  document.querySelectorAll('#tab-game [data-mode]').forEach((b) => {
    b.addEventListener('click', async () => {
      try {
        await api('/api/admin/game/mode', { method: 'POST', body: { mode: b.dataset.mode } });
        toast(`Mode: ${b.dataset.mode.toUpperCase()}`);
        loadGame();
      } catch (e) { toast(e.message, true); }
    });
  });

  document.getElementById('forceAtBtn').addEventListener('click', async () => {
    const val = parseFloat(document.getElementById('forceAtInput').value);
    if (!Number.isFinite(val) || val < 1.01) { toast('Enter a valid multiplier ≥ 1.01', true); return; }
    try {
      const out = await api('/api/admin/game/force-crash-at', { method: 'POST', body: { crashPoint: val } });
      toast(`Crash at ${val.toFixed(2)}x ${out.scheduled ? 'scheduled' : (out.queued ? 'queued' : 'triggered')}`);
      loadGame();
    } catch (e) { toast(e.message, true); }
  });

  document.getElementById('crashNowBtn').addEventListener('click', async () => {
    try {
      const out = await api('/api/admin/game/force-crash-now', { method: 'POST' });
      toast(`Crashed at ${Number(out.crashPoint).toFixed(2)}x`);
      loadGame();
    } catch (e) { toast(e.message, true); }
  });

  document.getElementById('queueBtn').addEventListener('click', async () => {
    const val = parseFloat(document.getElementById('forceAtInput').value);
    if (!Number.isFinite(val) || val < 1.01) { toast('Enter a valid multiplier ≥ 1.01', true); return; }
    try {
      await api('/api/admin/game/queue-crash', { method: 'POST', body: { crashPoint: val } });
      toast(`Queued crash at ${val.toFixed(2)}x`);
      loadGame();
    } catch (e) { toast(e.message, true); }
  });

  document.getElementById('clearQueueBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/game/clear-queue', { method: 'POST' });
      toast('Queue cleared');
      loadGame();
    } catch (e) { toast(e.message, true); }
  });

  document.getElementById('pauseBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/game/pause', { method: 'POST' });
      toast('Game will pause after current round');
      loadGame();
    } catch (e) { toast(e.message, true); }
  });

  document.getElementById('resumeBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/game/resume', { method: 'POST' });
      toast('Game resumed');
      loadGame();
    } catch (e) { toast(e.message, true); }
  });
}

function updateGameTab(g) {
  const set = (id, text, cls) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = cls || '';
  };

  set('gcPhase', g.phase, g.phase === 'CRASHED' ? 'dead' : (g.phase === 'PAUSED' ? 'amber' : ''));
  set('gcRoundId', g.round ? '#' + String(g.round.id).padStart(6, '0') : '—');
  set('gcMult', Number(g.multiplier || 1).toFixed(2) + 'x', g.phase === 'CRASHED' ? 'dead' : '');
  set('gcCrashPt', g.round?.crashPoint ? Number(g.round.crashPoint).toFixed(2) + 'x' : 'hidden (auto)');
  set('gcForced', g.round?.forced ? 'YES (' + (g.round.forcedBy || '') + ')' : 'no', g.round?.forced ? 'amber' : '');
  set('gcPaused', g.paused ? 'YES' : 'no', g.paused ? 'amber' : '');
  set('gcActive', `${g.activePlayers ?? 0} real / ${g.fakeBotsCount ?? 0} fake`);

  const autoBtn = document.getElementById('gcModeAuto');
  const manBtn = document.getElementById('gcModeManual');
  if (autoBtn) autoBtn.classList.toggle('active', g.adminMode === 'auto');
  if (manBtn) manBtn.classList.toggle('active', g.adminMode === 'manual');

  const queueEl = document.getElementById('gcQueueList');
  if (queueEl) {
    const q = g.forcedQueue || [];
    queueEl.innerHTML = q.length
      ? q.map((x) => `<span class="queue-pill">${Number(x.crashPoint).toFixed(2)}x</span>`).join('')
      : '<span style="font-size:12px;color:var(--muted)">Queue is empty</span>';
  }

  const pb = document.getElementById('pauseBtn');
  const rb = document.getElementById('resumeBtn');
  if (pb) pb.disabled = !!g.paused;
  if (rb) rb.disabled = !g.paused;

  const roundsEl = document.getElementById('gcRecentRounds');
  if (roundsEl) {
    const hist = g.history || [];
    roundsEl.innerHTML = hist.map((h) => `<tr>
      <td class="mono">${esc(h.roundUid)}</td>
      <td class="${Number(h.crashPoint) < 2 ? 'amt-out' : 'amt-in'}">${Number(h.crashPoint).toFixed(2)}x</td>
      <td>${h.forced ? '<span class="status status-pending">ADMIN</span>' : '<span class="status">AUTO</span>'}</td>
      <td>${fmtDate(h.endedAt)}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="empty">No rounds yet</td></tr>';
  }
}

async function loadGame() {
  const el = document.getElementById('tab-game');
  if (!el) return;
  try {
    const g = await api('/api/admin/game/state');
    if (!gameTabBuilt) {
      buildGameTab(el);
      gameTabBuilt = true;
    }
    updateGameTab(g);
  } catch (e) {
    if (!gameTabBuilt) {
      el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }
}

/* ---------- USERS ---------- */

async function loadUsers() {
  const el = document.getElementById('tab-users');
  el.innerHTML = `
    <h2>Users</h2>
    <div class="field">
      <label>Search (username, phone, user ID)</label>
      <input id="userSearch" placeholder="Search..." />
    </div>
    <div id="usersTable"></div>
  `;

  const searchEl = document.getElementById('userSearch');
  let searchTimer = null;
  searchEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => refreshUsersTable(searchEl.value.trim()), 300);
  });
  refreshUsersTable('');
}

async function refreshUsersTable(q) {
  const box = document.getElementById('usersTable');
  if (!box) return;
  try {
    const d = await api('/api/admin/users' + (q ? '?q=' + encodeURIComponent(q) : ''));
    const rows = d.users || [];
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>User ID</th><th>Username</th><th>Phone</th><th>Available</th><th>Locked</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows.map((u) => `<tr>
        <td class="mono">${esc(u.id)}</td>
        <td>${esc(u.username)}</td>
        <td>${esc(u.phone)}</td>
        <td class="amt-in">${fmtKes(u.available_cents)}</td>
        <td>${fmtKes(u.locked_cents)}</td>
        <td><span class="status status-${esc(u.status)}">${esc(u.status)}</span></td>
        <td class="actions-cell">
          <button class="btn btn-ghost tiny" data-action="view-user" data-id="${esc(u.id)}">View</button>
          <button class="btn btn-secondary tiny" data-action="credit-user" data-id="${esc(u.id)}">Credit</button>
          <button class="btn btn-danger tiny" data-action="debit-user" data-id="${esc(u.id)}">Debit</button>
        </td>
      </tr>`).join('') || '<tr><td colspan="7" class="empty">No users found</td></tr>'}
      </tbody>
    </table></div>`;

    box.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        if (action === 'view-user') {
          showUserDetail(id);
        } else if (action === 'credit-user') {
          const amt = prompt('Credit amount (KES):', '100');
          if (!amt) return;
          const reason = prompt('Reason:', 'Support credit') || 'Support credit';
          try {
            await api(`/api/admin/users/${id}/credit`, { method: 'POST', body: { amount: parseFloat(amt), reason } });
            toast('Credited');
            refreshUsersTable(q);
          } catch (e) { toast(e.message, true); }
        } else if (action === 'debit-user') {
          const amt = prompt('Debit amount (KES):', '100');
          if (!amt) return;
          const reason = prompt('Reason:', 'Support debit') || 'Support debit';
          try {
            await api(`/api/admin/users/${id}/debit`, { method: 'POST', body: { amount: parseFloat(amt), reason } });
            toast('Debited');
            refreshUsersTable(q);
          } catch (e) { toast(e.message, true); }
        }
      });
    });
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

async function showUserDetail(id) {
  try {
    const d = await api(`/api/admin/users/${id}`);
    const u = d.user;
    const b = d.balance;
    alert(`User: ${u.username}\nID: ${u.id}\nPhone: ${u.phone}\n\nAvailable: ${fmtKes(b.available_cents)}\nLocked: ${fmtKes(b.locked_cents)}\nTotal: ${fmtKes(b.total_cents)}\n\nRecent transactions: ${d.transactions.length}`);
  } catch (e) { toast(e.message, true); }
}

/* ---------- BROADCAST ---------- */

function loadBroadcast() {
  const el = document.getElementById('tab-broadcast');
  el.innerHTML = `
    <h2>Broadcast</h2>
    <div class="gc-card">
      <div class="field"><label>Title</label><input id="bcastTitle" placeholder="System update" /></div>
      <div class="field"><label>Message</label><textarea id="bcastBody" rows="4" placeholder="Your message..."></textarea></div>
      <div class="field"><label>User ID (leave blank to broadcast to ALL active users)</label><input id="bcastUser" placeholder="Optional: LND-XXXXX" /></div>
      <div class="btn-row">
        <button id="sendBroadcastBtn" class="btn btn-primary">Send Broadcast</button>
      </div>
    </div>
  `;

  document.getElementById('sendBroadcastBtn').addEventListener('click', async () => {
    const title = document.getElementById('bcastTitle').value.trim();
    const body = document.getElementById('bcastBody').value.trim();
    const userId = document.getElementById('bcastUser').value.trim();
    if (!title || !body) { toast('Title and body required', true); return; }
    try {
      const out = await api('/api/admin/broadcast', { method: 'POST', body: { title, body, userId: userId || undefined } });
      toast(`Sent to ${out.sent} user${out.sent === 1 ? '' : 's'}`);
      document.getElementById('bcastTitle').value = '';
      document.getElementById('bcastBody').value = '';
    } catch (e) { toast(e.message, true); }
  });
}

/* ---------- AUDIT ---------- */

async function loadAudit() {
  const el = document.getElementById('tab-audit');
  try {
    const d = await api('/api/admin/audit');
    const rows = d.audit || [];
    el.innerHTML = `
      <h2>Audit Log</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Time</th><th>Admin</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td>${fmtDate(r.created_at)}</td>
          <td>${esc(r.admin_username || '—')}</td>
          <td>${esc(r.action)}</td>
          <td class="mono">${esc(r.target_type ? `${r.target_type}:${r.target_id}` : '—')}</td>
          <td class="mono" style="max-width:320px;white-space:normal;word-break:break-all;font-size:10px;">${esc(r.details || '')}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="empty">No audit entries yet</td></tr>'}
        </tbody>
      </table></div>
    `;
  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

/* ---------- INIT ---------- */

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('loginError');
    errEl.textContent = '';
    try {
      const res = await api('/api/admin/login', {
        method: 'POST',
        body: {
          username: document.getElementById('loginUsername').value,
          password: document.getElementById('loginPassword').value
        }
      });
      state.admin = res.admin;
      state.csrf = res.csrf;
      showApp();
      updateBadge();
    } catch (e) {
      errEl.textContent = e.message;
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch {}
    state.admin = null;
    state.csrf = '';
    gameTabBuilt = false;
    showLogin();
  });

  document.querySelectorAll('nav.tabs button[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
    });
  });

  document.addEventListener('admin:expired', () => {
    state.admin = null;
    state.csrf = '';
    gameTabBuilt = false;
    showLogin();
  });

  api('/api/admin/me').then((me) => {
    state.admin = me.admin;
    state.csrf = me.csrf;
    showApp();
    updateBadge();
  }).catch(() => showLogin());
});