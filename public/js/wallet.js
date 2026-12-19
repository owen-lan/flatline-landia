import { api } from './api.js';
import { state, emit, kes, fmtDate, esc, showToast } from './state.js';

let inited = false;
const polling = new Map();

function uuid() {
  return (window.crypto?.randomUUID && window.crypto.randomUUID()) ||
    (Date.now().toString(36) + Math.random().toString(36).slice(2));
}

export async function refreshBalance() {
  const res = await api('/api/wallet/balance');
  state.balance = res.balance;
  updateBalanceUI();
  emit('wallet:changed', res.balance);
  return res.balance;
}

export function updateBalanceUI() {
  const b = state.balance || {};
  const hb = document.getElementById('headerBalance');
  if (hb) hb.textContent = (Number(b.available_cents || 0) / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  document.querySelectorAll('[data-balance-available]').forEach((el) => { el.textContent = kes(b.available_cents); });
  document.querySelectorAll('[data-balance-locked]').forEach((el) => { el.textContent = kes(b.locked_cents); });
  document.querySelectorAll('[data-balance-total]').forEach((el) => { el.textContent = kes(b.total_cents); });

  const map = {
    accAvailable: b.available_cents,
    accLocked: b.locked_cents,
    accTotal: b.total_cents
  };
  Object.entries(map).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = kes(val);
  });
}

function txTable(rows) {
  if (!rows || !rows.length) return '<div class="empty">No transactions yet</div>';
  return `<table>
    <thead><tr><th>Date</th><th>Type</th><th>Method</th><th>Amount</th><th>Status</th><th>Ref</th></tr></thead>
    <tbody>
      ${rows.map((t) => `<tr>
        <td>${fmtDate(t.created_at)}</td>
        <td>${esc(t.type)}</td>
        <td>${esc(t.method || '-')}</td>
        <td class="${t.direction === 'credit' ? 'amt-in' : 'amt-out'}">${t.direction === 'credit' ? '+' : '-'}${kes(t.amount_cents)}</td>
        <td><span class="status status-${esc(t.status)}">${esc(t.status)}</span></td>
        <td class="mono">${esc(t.provider_ref || t.id)}</td>
      </tr>`).join('')}
    </tbody>
  </table>`;
}

async function renderRecent() {
  const box = document.getElementById('walletRecent');
  if (!box) return;
  try {
    const res = await api('/api/wallet/transactions?limit=8');
    box.innerHTML = txTable(res.transactions);
  } catch {
    box.innerHTML = '<div class="empty">Could not load transactions</div>';
  }
}

export async function renderHistory() {
  const box = document.getElementById('historyTable');
  if (!box) return;
  try {
    const res = await api('/api/wallet/transactions?limit=100');
    box.innerHTML = txTable(res.transactions);
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function renderDepositInfo() {
  const box = document.getElementById('depositInfoBox');
  if (!box || !state.config?.deposit) return;

  const d = state.config.deposit;
  const L = state.config.limits || {};

  const assets = d.crypto.assets.map((a) =>
    `<div class="info-line"><span>${esc(a)}</span><code>${esc(d.crypto.addresses[a])}</code></div>`
  ).join('');

  box.innerHTML = `
    <div class="info-line"><span>M-Pesa Paybill/Till</span><code>${esc(d.mpesaNumber)}</code></div>
    ${assets}
    <div class="info-line"><span>Deposit Limits</span><code>KES ${L.minDepositKes ?? 50} – ${L.maxDepositKes ?? '250,000'}</code></div>
    <div class="info-line"><span>Withdrawal Limits</span><code>KES ${L.minWithdrawKes ?? '1,000'} – ${L.maxWithdrawKes ?? '250,000'}</code></div>
    <div class="info-line"><span>Bet Limits</span><code>KES ${L.minBetKes ?? 20} – ${L.maxBetKes ?? '20,000'}</code></div>
  `;
}

export function renderWallet() {
  updateBalanceUI();
  renderDepositInfo();
  renderRecent();
}

function openModal(id) {
  const m = document.getElementById(id);
  if (m) {
    m.classList.add('open');
    m.setAttribute('aria-hidden', 'false');
  }
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) {
    m.classList.remove('open');
    m.setAttribute('aria-hidden', 'true');
  }
}

function drawPseudoQR(canvasEl, seed) {
  const c = canvasEl.getContext('2d');
  const size = 132, n = 25, cell = size / n;
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.clearRect(0, 0, size, size);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, size, size);

  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const rnd = () => {
    h ^= h << 13; h >>>= 0;
    h ^= h >>> 17;
    h ^= h << 5; h >>>= 0;
    return h / 4294967296;
  };

  c.fillStyle = '#04141f';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const inFinder = (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8);
      if (inFinder) continue;
      if (rnd() < 0.5) c.fillRect(x * cell, y * cell, cell, cell);
    }
  }

  const finder = (fx, fy) => {
    c.fillStyle = '#04141f'; c.fillRect(fx * cell, fy * cell, 7 * cell, 7 * cell);
    c.fillStyle = '#fff'; c.fillRect((fx + 1) * cell, (fy + 1) * cell, 5 * cell, 5 * cell);
    c.fillStyle = '#04141f'; c.fillRect((fx + 2) * cell, (fy + 2) * cell, 3 * cell, 3 * cell);
  };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);

  c.fillStyle = 'rgba(255,255,255,.93)';
  c.fillRect(size * 0.28, size * 0.40, size * 0.44, size * 0.20);
  c.fillStyle = '#ff3b5c';
  c.font = 'bold 11px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('PAY', size / 2, size / 2);
}

function updateCryptoUI() {
  const assetEl = document.getElementById('cryptoAsset');
  const kesEl = document.getElementById('cryptoKes');
  const amtEl = document.getElementById('cryptoAmount');
  const addrEl = document.getElementById('cryptoAddress');
  const qr = document.getElementById('qrCanvas');
  if (!assetEl || !state.config?.deposit) return;

  const asset = assetEl.value;
  const cfg = state.config.deposit.crypto;
  const rate = cfg.ratesKes[asset] || 1;
  const kesVal = Math.max(0, parseFloat(kesEl.value) || 0);
  const dec = cfg.decimals[asset] ?? 2;
  const pay = (kesVal / rate).toFixed(dec);

  amtEl.textContent = `${pay} ${asset.split('_')[0]}`;
  addrEl.textContent = cfg.addresses[asset] || '—';
  drawPseudoQR(qr, asset + addrEl.textContent);
}

function pollDeposit(id, statusEl) {
  if (polling.has(id)) return;

  const interval = setInterval(async () => {
    try {
      const res = await api(`/api/wallet/deposits/${id}`);
      const d = res.deposit;

      if (d.status === 'completed') {
        clearInterval(interval);
        polling.delete(id);
        statusEl.innerHTML = '<span class="ok">✓ Deposit confirmed and credited</span>';
        await refreshBalance();
        emit('messages:refresh');
        renderWallet();
        showToast('Deposit confirmed');
      } else if (d.status === 'failed') {
        clearInterval(interval);
        polling.delete(id);
        statusEl.innerHTML = '<span class="err">Deposit failed</span>';
        emit('messages:refresh');
      }
    } catch {
      clearInterval(interval);
      polling.delete(id);
    }
  }, 1800);

  polling.set(id, interval);
  setTimeout(() => {
    if (polling.has(id)) {
      clearInterval(polling.get(id));
      polling.delete(id);
    }
  }, 120000);
}

function pollWithdrawal(id, statusEl) {
  if (polling.has(id)) return;

  const interval = setInterval(async () => {
    try {
      const res = await api(`/api/wallet/withdrawals/${id}`);
      const w = res.withdrawal;

      if (w.status === 'completed') {
        clearInterval(interval);
        polling.delete(id);
        statusEl.innerHTML = `<span class="ok">✓ Withdrawal completed</span> · Ref: ${esc(w.provider_ref || w.id)}`;
        await refreshBalance();
        emit('messages:refresh');
        renderWallet();
        showToast('Withdrawal completed');
      } else if (w.status === 'rejected') {
        clearInterval(interval);
        polling.delete(id);
        statusEl.innerHTML = '<span class="err">Withdrawal rejected — funds returned</span>';
        await refreshBalance();
        emit('messages:refresh');
        renderWallet();
      }
    } catch {
      clearInterval(interval);
      polling.delete(id);
    }
  }, 1900);

  polling.set(id, interval);
  setTimeout(() => {
    if (polling.has(id)) {
      clearInterval(polling.get(id));
      polling.delete(id);
    }
  }, 180000);
}

export function initWallet() {
  if (inited) return;
  inited = true;

  const depositModal = document.getElementById('depositModal');
  const withdrawModal = document.getElementById('withdrawModal');

  document.getElementById('openDepositBtn').addEventListener('click', () => {
    openModal('depositModal');
    const phone = document.getElementById('mpesaPhone');
    if (phone && !phone.value && state.user?.phone) phone.value = state.user.phone;
    updateCryptoUI();
  });

  document.getElementById('openWithdrawBtn').addEventListener('click', () => {
    openModal('withdrawModal');
    const dest = document.getElementById('wdDestination');
    if (dest && state.user?.phone) dest.value = state.user.phone;
  });

  document.getElementById('closeDeposit').addEventListener('click', () => closeModal('depositModal'));
  document.getElementById('closeWithdraw').addEventListener('click', () => closeModal('withdrawModal'));

  depositModal.addEventListener('click', (e) => { if (e.target === depositModal) closeModal('depositModal'); });
  withdrawModal.addEventListener('click', (e) => { if (e.target === withdrawModal) closeModal('withdrawModal'); });

  document.querySelectorAll('.tab-btn[data-dep-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn[data-dep-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.depTab;
      document.getElementById('depMpesaPanel').hidden = tab !== 'mpesa';
      document.getElementById('depCryptoPanel').hidden = tab !== 'crypto';
      if (tab === 'crypto') updateCryptoUI();
    });
  });

  document.getElementById('mpesaPayBtn').addEventListener('click', async () => {
    const statusEl = document.getElementById('mpesaStatus');
    const btn = document.getElementById('mpesaPayBtn');
    const amount = parseFloat(document.getElementById('mpesaAmount').value);
    const phone = document.getElementById('mpesaPhone').value.trim();

    if (!Number.isFinite(amount) || amount < 50) {
      statusEl.innerHTML = '<span class="err">Minimum deposit is KES 50</span>';
      return;
    }
    if (amount > 250000) {
      statusEl.innerHTML = '<span class="err">Maximum deposit is KES 250,000</span>';
      return;
    }
    
    if (!/^(?:\+?254|0)?(7|1)\d{8}$/.test(phone.replace(/\s+/g, ''))) {
      statusEl.innerHTML = '<span class="err">Enter a valid Safaricom number</span>';
      return;
    }

    btn.disabled = true;
    statusEl.innerHTML = '<span class="spinner"></span> Sending STK push...';

    try {
      const res = await api('/api/wallet/deposit/mpesa', {
        method: 'POST',
        body: { amount, phone, idempotencyKey: uuid() }
      });
      statusEl.innerHTML = 'STK push sent. Enter your M-Pesa PIN on your phone...';
      pollDeposit(res.deposit.id, statusEl);
      emit('messages:refresh');
    } catch (e) {
      statusEl.innerHTML = `<span class="err">${esc(e.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('cryptoAsset').addEventListener('change', updateCryptoUI);
  document.getElementById('cryptoKes').addEventListener('input', updateCryptoUI);

  document.getElementById('copyAddr').addEventListener('click', async () => {
    const txt = document.getElementById('cryptoAddress').textContent;
    const btn = document.getElementById('copyAddr');
    try {
      await navigator.clipboard.writeText(txt);
      btn.textContent = 'Copied!';
    } catch {
      const ta = document.createElement('textarea');
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
      btn.textContent = 'Copied!';
    }
    setTimeout(() => { btn.textContent = 'Copy address'; }, 1500);
  });

  document.getElementById('cryptoPayBtn').addEventListener('click', async () => {
    const statusEl = document.getElementById('cryptoStatus');
    const btn = document.getElementById('cryptoPayBtn');
    const asset = document.getElementById('cryptoAsset').value;
    const amount = parseFloat(document.getElementById('cryptoKes').value);

    if (!Number.isFinite(amount) || amount < 50) {
      statusEl.innerHTML = '<span class="err">Minimum deposit is KES 50</span>';
      return;
    }
    if (amount > 250000) {
      statusEl.innerHTML = '<span class="err">Maximum deposit is KES 250,000</span>';
      return;
    }

    btn.disabled = true;
    statusEl.innerHTML = '<span class="spinner"></span> Creating invoice...';

    try {
      const res = await api('/api/wallet/deposit/crypto', {
        method: 'POST',
        body: { asset, amount, idempotencyKey: uuid() }
      });
      const d = res.deposit;
      const meta = d.meta || {};
      document.getElementById('cryptoAddress').textContent = d.address || meta.address || '—';
      document.getElementById('cryptoAmount').textContent =
        `${meta.payAmount || '—'} ${meta.payCurrency || asset}`;
      drawPseudoQR(document.getElementById('qrCanvas'), d.address || d.id);

      statusEl.textContent = 'Send the exact amount to the address above. Waiting for confirmation...';
      pollDeposit(d.id, statusEl);
      emit('messages:refresh');
    } catch (e) {
      statusEl.innerHTML = `<span class="err">${esc(e.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('wdMethod').addEventListener('change', (e) => {
    const isMpesa = e.target.value === 'mpesa';
    document.getElementById('wdDestLabel').textContent = isMpesa ? 'M-Pesa Number' : 'Crypto Address';
    const dest = document.getElementById('wdDestination');
    dest.placeholder = isMpesa ? '07XX XXX XXX' : 'Paste wallet address';
    if (isMpesa && state.user?.phone) dest.value = state.user.phone;
  });

  document.getElementById('wdSubmit').addEventListener('click', async () => {
    const statusEl = document.getElementById('wdStatus');
    const btn = document.getElementById('wdSubmit');

    const amount = parseFloat(document.getElementById('wdAmount').value);
    const method = document.getElementById('wdMethod').value;
    const destination = document.getElementById('wdDestination').value.trim();
    const pin = document.getElementById('wdPin').value;

    if (!Number.isFinite(amount) || amount < 1000) {
      statusEl.innerHTML = '<span class="err">Minimum withdrawal is KES 1,000</span>';
      return;
    }
    if (amount > 250000) {
      statusEl.innerHTML = '<span class="err">Maximum withdrawal is KES 250,000</span>';
      return;
    }

    if (!/^\d{4}$/.test(pin)) {
      statusEl.innerHTML = '<span class="err">PIN must be 4 digits</span>';
      return;
    }

    btn.disabled = true;
    statusEl.innerHTML = '<span class="spinner"></span> Processing withdrawal...';

    try {
      const res = await api('/api/wallet/withdraw', {
        method: 'POST',
        body: { amount, method, destination, pin, idempotencyKey: uuid() }
      });
      statusEl.innerHTML = `Withdrawal ${esc(res.withdrawal.status)}. ID: ${esc(res.withdrawal.id)}`;
      await refreshBalance();
      emit('messages:refresh');
      pollWithdrawal(res.withdrawal.id, statusEl);
    } catch (e) {
      statusEl.innerHTML = `<span class="err">${esc(e.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('walletRefreshBtn').addEventListener('click', async () => {
    try {
      await refreshBalance();
      renderWallet();
      showToast('Balance refreshed');
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('historyRefreshBtn').addEventListener('click', renderHistory);

  document.addEventListener('messages:refresh', async () => {
    const mod = await import('./messages.js');
    mod.loadMessages();
  });
}