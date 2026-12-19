import { api } from './api.js';
import { fmtDate, esc, showToast } from './state.js';

let inited = false;

export async function loadMessages() {
  const listEl = document.getElementById('messagesList');
  const badge = document.getElementById('msgBadge');
  if (!listEl) return;

  try {
    const res = await api('/api/messages');
    const list = res.messages || [];

    if (res.unread > 0) {
      badge.hidden = false;
      badge.textContent = res.unread;
    } else {
      badge.hidden = true;
    }

    if (!list.length) {
      listEl.innerHTML = '<div class="empty">No messages yet</div>';
      return;
    }

    listEl.innerHTML = list.map((m) => `
      <div class="message-item ${m.is_read ? '' : 'unread'}" data-id="${esc(m.id)}">
        <div class="msg-head">
          <b>${esc(m.title)}</b>
          <span>${fmtDate(m.created_at)}</span>
        </div>
        <div class="msg-body">${esc(m.body)}</div>
        <div class="msg-cat">${esc(m.category)}</div>
      </div>
    `).join('');
  } catch (e) {
    listEl.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

export function initMessages() {
  if (inited) return;
  inited = true;

  document.getElementById('markAllReadBtn').addEventListener('click', async () => {
    try {
      await api('/api/messages/read-all', { method: 'POST' });
      await loadMessages();
      showToast('All messages marked read');
    } catch (e) { showToast(e.message); }
  });

  document.getElementById('messagesRefreshBtn').addEventListener('click', loadMessages);

  document.getElementById('messagesList').addEventListener('click', async (e) => {
    const item = e.target.closest('.message-item');
    if (!item) return;
    if (item.classList.contains('unread')) {
      try {
        await api(`/api/messages/${item.dataset.id}/read`, { method: 'POST' });
        await loadMessages();
      } catch (e) { showToast(e.message); }
    }
  });

  document.addEventListener('messages:refresh', loadMessages);
}