// Demo-only check: client-side code cannot enforce access control.
const DEMO_PASSWORD_HASH = '8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918';
const DEMO_SESSION_KEY = 'otmetka-demo-session';
const loginPage = document.querySelector('#login-page');
const appShell = document.querySelector('#app-shell');
const loginForm = document.querySelector('#login-form');
const loginName = document.querySelector('#login-name');
const loginPassword = document.querySelector('#login-password');
const loginError = document.querySelector('#login-error');

function showJournal(visible) {
  loginPage.hidden = visible;
  appShell.hidden = !visible;
  if (!visible) loginName.focus();
}

async function passwordHash(password) {
  if (!globalThis.crypto?.subtle) throw new Error('Вход доступен через HTTPS или localhost в современном браузере.');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  loginError.textContent = '';
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const hash = await passwordHash(loginPassword.value);
    if (loginName.value !== 'admin' || hash !== DEMO_PASSWORD_HASH) {
      loginError.textContent = 'Неверный логин или пароль.';
      loginPassword.value = '';
      loginPassword.focus();
      return;
    }
    try { sessionStorage.setItem(DEMO_SESSION_KEY, 'active'); } catch { /* The current page session still works. */ }
    loginForm.reset();
    showJournal(true);
  } catch (error) {
    loginError.textContent = error.message || 'Не удалось выполнить вход.';
  } finally {
    submit.disabled = false;
  }
});

document.querySelector('#logout').addEventListener('click', () => {
  try { sessionStorage.removeItem(DEMO_SESSION_KEY); } catch { /* Nothing to clear. */ }
  loginForm.reset();
  loginError.textContent = '';
  showJournal(false);
});

let activeSession = false;
try { activeSession = sessionStorage.getItem(DEMO_SESSION_KEY) === 'active'; } catch { /* Start logged out. */ }
showJournal(activeSession);
