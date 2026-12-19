import { api } from './api.js';
import { state, showToast } from './state.js';

let inited = false;

export function initProfile() {
  if (inited) return;
  inited = true;

  document.getElementById('profileSaveUsername').addEventListener('click', saveUsername);
  document.getElementById('profileSavePhone').addEventListener('click', savePhone);
  document.getElementById('profileSavePassword').addEventListener('click', savePassword);
  document.getElementById('profileSavePin').addEventListener('click', savePin);
}

export function renderProfile() {
  if (!state.user) return;
  document.getElementById('profileUserId').textContent = state.user.id;
  document.getElementById('profileCreated').textContent = new Date(state.user.created_at).toLocaleString();
  document.getElementById('profileUsername').value = state.user.username || '';
  document.getElementById('profilePhone').value = state.user.phone || '';
}

async function saveUsername() {
  const username = document.getElementById('profileUsername').value.trim();
  if (!username) return showToast('Username required');
  try {
    const res = await api('/api/auth/profile', { method: 'POST', body: { username } });
    state.user = res.user;
    document.getElementById('userName').textContent = res.user.username;
    showToast('Username updated');
  } catch (e) { showToast(e.message); }
}

async function savePhone() {
  const phone = document.getElementById('profilePhone').value.trim();
  if (!phone) return showToast('Phone required');
  try {
    const res = await api('/api/auth/profile', { method: 'POST', body: { phone } });
    state.user = res.user;
    showToast('Phone updated');
  } catch (e) { showToast(e.message); }
}

async function savePassword() {
  const currentPassword = document.getElementById('profileCurrentPw').value;
  const newPassword = document.getElementById('profileNewPw').value;
  if (!currentPassword || !newPassword) return showToast('Fill both password fields');
  try {
    await api('/api/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
    document.getElementById('profileCurrentPw').value = '';
    document.getElementById('profileNewPw').value = '';
    showToast('Password changed');
  } catch (e) { showToast(e.message); }
}

async function savePin() {
  const currentPin = document.getElementById('profileCurrentPin').value;
  const newPin = document.getElementById('profileNewPin').value;
  if (!/^\d{4}$/.test(currentPin) || !/^\d{4}$/.test(newPin)) {
    return showToast('PIN must be 4 digits');
  }
  try {
    await api('/api/auth/change-pin', { method: 'POST', body: { currentPin, newPin } });
    document.getElementById('profileCurrentPin').value = '';
    document.getElementById('profileNewPin').value = '';
    showToast('PIN changed');
  } catch (e) { showToast(e.message); }
}