import { state } from './state.js';

let csrf = '';

export function setCsrf(token) {
  csrf = token || '';
  state.csrf = csrf;
}

export async function api(path, options = {}) {
  const opts = { credentials: 'include', ...options, headers: { ...(options.headers || {}) } };

  if (opts.body && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
    opts.headers['Content-Type'] = 'application/json';
  }

  const method = (opts.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    opts.headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(path, opts);
  let data = null;
  try { data = await res.json(); } catch {}

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    if (res.status === 401) {
      document.dispatchEvent(new CustomEvent('auth:expired'));
    }
    throw err;
  }

  return data;
}