import { api, getToken, saveSession } from './api.js';

const form = document.getElementById('authForm');
const submitButton = document.getElementById('authSubmit');
const message = document.getElementById('authMessage');
const tabs = document.querySelectorAll('.tab');
let mode = 'login';

if (getToken()) {
  api('/api/auth/me')
    .then(() => { window.location.href = '/lobby.html'; })
    .catch(() => {});
}

for (const tab of tabs) {
  tab.addEventListener('click', () => {
    mode = tab.dataset.mode;
    tabs.forEach((t) => t.classList.toggle('active', t === tab));
    submitButton.textContent = mode === 'login' ? 'Log in' : 'Create account';
    form.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    showMessage('');
  });
}

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle('error', isError);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const credentials = { username: form.username.value.trim(), password: form.password.value };
  submitButton.disabled = true;
  try {
    if (mode === 'register') {
      await api('/api/auth/register', { method: 'POST', body: credentials });
    }
    const { token, user } = await api('/api/auth/login', { method: 'POST', body: credentials });
    saveSession(token, user);
    window.location.href = '/lobby.html';
  } catch (err) {
    showMessage(err.message, true);
  } finally {
    submitButton.disabled = false;
  }
});
