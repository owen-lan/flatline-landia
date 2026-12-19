import { api, setCsrf } from './api.js';
import { state, showToast } from './state.js';
import { initAuth, showAuth, showApp } from './auth.js';
import { refreshBalance, initWallet, renderWallet, renderHistory } from './wallet.js';
import { initMessages, loadMessages } from './messages.js';
import { initRewards, loadRewards } from './rewards.js';
import { initGame, startGameStream } from './game.js';
import { initProfile, renderProfile } from './profile.js';

let appInited = false;

function renderUser() {
  if (!state.user) return;
  document.getElementById('userName').textContent = state.user.username;
  document.getElementById('userId').textContent = state.user.id;
}

function renderAccount() {
  if (!state.user) return;
  document.getElementById('accUserId').textContent = state.user.id;
  document.getElementById('accUsername').textContent = state.user.username;
  document.getElementById('accPhone').textContent = state.user.phone;
  document.getElementById('accCreated').textContent = new Date(state.user.created_at).toLocaleString();

  const b = state.balance || {};
  const fmt = (c) => 'KES ' + (Number(c || 0) / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  document.getElementById('accAvailable').textContent = fmt(b.available_cents);
  document.getElementById('accLocked').textContent = fmt(b.locked_cents);
  document.getElementById('accTotal').textContent = fmt(b.total_cents);
}

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== 'view-' + name; });
  document.querySelectorAll('#mainNav button[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === name);
  });

  if (name === 'wallet') renderWallet();
  if (name === 'messages') loadMessages();
  if (name === 'history') renderHistory();
  if (name === 'bonuses') loadRewards();
  if (name === 'profile') renderProfile();
  if (name === 'account') renderAccount();
  if (name === 'game') {
    setTimeout(() => document.dispatchEvent(new CustomEvent('game:resize')), 40);
  }
}

function initNav() {
  document.querySelectorAll('#mainNav button[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => showView(btn.dataset.view));
  });
}

async function boot() {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    state.balance = me.balance;
    setCsrf(me.csrf);

    const cfg = await api('/api/config');
    state.config = cfg;

    showApp();
    renderUser();

    if (!appInited) {
      initNav();
      initWallet();
      initMessages();
      initRewards();
      initProfile();
      initGame();
      appInited = true;
    }

    showView('game');
    await Promise.all([refreshBalance(), loadMessages(), loadRewards()]);
    renderAccount();
    renderWallet();
    startGameStream();
  } catch {
    showAuth();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initAuth(boot);

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    state.user = null;
    setTimeout(() => location.reload(), 80);
  });

  document.getElementById('refreshBalBtn').addEventListener('click', async () => {
    try {
      await refreshBalance();
      showToast('Balances refreshed');
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('soundBtn').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('game:toggle-sound'));
  });

  document.addEventListener('wallet:changed', () => renderAccount());

  boot();
});