import { api } from './api.js';
import { kes, fmtDate, esc, showToast } from './state.js';
import { refreshBalance } from './wallet.js';

let inited = false;

export async function loadRewards() {
  const listEl = document.getElementById('rewardsList');
  if (!listEl) return;

  try {
    const res = await api('/api/rewards');
    const rewards = res.rewards || [];

    if (!rewards.length) {
      listEl.innerHTML = '<div class="empty">No bonuses or gifts yet</div>';
      return;
    }

    listEl.innerHTML = rewards.map((r) => `
      <div class="reward-card ${esc(r.status)}">
        <div>
          <b>${esc(r.title)}</b>
          <div class="muted">${esc(r.kind.toUpperCase())} · Code ${esc(r.code)}</div>
          <div class="muted">Expires: ${r.expires_at ? fmtDate(r.expires_at) : '—'}</div>
        </div>
        <div class="reward-right">
          <div class="reward-amt">${kes(r.amount_cents)}</div>
          ${r.status === 'available'
            ? `<button class="btn btn-primary small" data-claim="${esc(r.id)}">Claim</button>`
            : `<span class="status status-${esc(r.status)}">${esc(r.status)}</span>`}
        </div>
      </div>
    `).join('');
  } catch (e) {
    listEl.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

export function initRewards() {
  if (inited) return;
  inited = true;

  document.getElementById('rewardsRefreshBtn').addEventListener('click', loadRewards);

  document.getElementById('rewardsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-claim]');
    if (!btn) return;

    btn.disabled = true;
    try {
      await api(`/api/rewards/${btn.dataset.claim}/claim`, { method: 'POST' });
      await refreshBalance();
      await loadRewards();
      document.dispatchEvent(new CustomEvent('messages:refresh'));
      showToast('Reward credited');
    } catch (err) {
      showToast(err.message);
      btn.disabled = false;
    }
  });
}