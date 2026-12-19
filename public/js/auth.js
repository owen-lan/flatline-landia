import { api, setCsrf } from './api.js';
import { state } from './state.js';

let onSuccessCb = null;

export function initAuth(onSuccess) {
  onSuccessCb = onSuccess;

  const tabLogin = document.getElementById('tabLogin');
  const tabSignup = document.getElementById('tabSignup');
  const loginForm = document.getElementById('loginForm');
  const signupForm = document.getElementById('signupForm');
  const loginError = document.getElementById('loginError');
  const signupError = document.getElementById('signupError');

  function switchTab(tab) {
    const isLogin = tab === 'login';
    tabLogin.classList.toggle('active', isLogin);
    tabSignup.classList.toggle('active', !isLogin);
    loginForm.hidden = !isLogin;
    signupForm.hidden = isLogin;
    loginError.textContent = '';
    signupError.textContent = '';
  }

  tabLogin.onclick = () => switchTab('login');
  tabSignup.onclick = () => switchTab('signup');

  loginForm.onsubmit = async (e) => {
    e.preventDefault();
    loginError.textContent = '';
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: {
          identifier: document.getElementById('loginIdentifier').value.trim(),
          password: document.getElementById('loginPassword').value
        }
      });
      setCsrf(res.csrf);
      state.user = res.user;
      state.balance = res.balance;
      if (onSuccessCb) onSuccessCb();
    } catch (err) {
      loginError.textContent = err.message;
    }
  };

  signupForm.onsubmit = async (e) => {
    e.preventDefault();
    signupError.textContent = '';

    const pin = document.getElementById('signupPin').value;
    const pin2 = document.getElementById('signupPin2').value;
    if (pin !== pin2) {
      signupError.textContent = 'PINs do not match';
      return;
    }

    try {
      const res = await api('/api/auth/signup', {
        method: 'POST',
        body: {
          username: document.getElementById('signupUsername').value.trim(),
          phone: document.getElementById('signupPhone').value.trim(),
          password: document.getElementById('signupPassword').value,
          pin
        }
      });
      setCsrf(res.csrf);
      state.user = res.user;
      state.balance = res.balance;
      if (onSuccessCb) onSuccessCb();
    } catch (err) {
      signupError.textContent = err.message;
    }
  };

  document.addEventListener('auth:expired', () => {
    state.user = null;
    showAuth();
  });
}

export function showAuth() {
  document.getElementById('appView').hidden = true;
  document.getElementById('authView').hidden = false;
}

export function showApp() {
  document.getElementById('authView').hidden = true;
  document.getElementById('appView').hidden = false;
}