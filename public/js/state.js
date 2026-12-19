export const state = {
  user: null,
  csrf: '',
  balance: { available_cents: 0, locked_cents: 0, total_cents: 0 },
  config: null
};

export function emit(name, detail) {
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

export function kes(cents) {
  return 'KES ' + (Number(cents || 0) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}