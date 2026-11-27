// popup/popup.js - toolbar popup
const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);

let st = null;

const LABELS = {
  connected:         ['var(--success)', 'Connected', 'Refresh session'],
  checking:          ['var(--warning)', 'Logging in…', 'Logging in…'],
  wrong_credentials: ['var(--danger)', 'Wrong username / password', 'Retry login'],
  needs_login:       ['var(--danger)', 'Not logged in', 'Log in now'],
  error:             ['var(--danger)', 'Login problem', 'Retry'],
  looping:           ['var(--warning)', 'Logins keep repeating', 'Retry'],
  offline:           ['var(--text-muted)', 'Offline', 'Retry'],
  off_campus:        ['var(--text-muted)', 'Not on IITG network', 'Try anyway'],
  no_creds:          ['var(--accent)', 'Setup required', 'Set credentials'],
  paused:            ['var(--text-muted)', 'Auto-login is off', 'Log in once'],
  idle:              ['var(--warning)', 'Checking…', 'Log in now'],
};

function ago(t) {
  if (!t) return '—';
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m ago` : new Date(t).toLocaleString();
}
function until(t) {
  const s = Math.max(0, Math.floor((t - Date.now()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}h ${m}m` : `${m}m ${String(r).padStart(2, '0')}s`;
}

function tickUi() {
  if (!st) return;
  $('meta-time').textContent = ago(st.lastLoginAt);
  $('meta-check').textContent = ago(st.lastCheckAt);

  if (st.paused || !st.settings.renewEnabled || !st.nextRenewAt || st.status !== 'connected') {
    $('meta-renew').textContent = st.settings && !st.settings.renewEnabled ? 'off' : '—';
  } else {
    $('meta-renew').textContent = st.nextRenewAt > Date.now() ? `in ${until(st.nextRenewAt)}` : 'renewing…';
  }

  const p = st.pause || {};
  $('toggle-sub').textContent = !st.paused ? 'On — logs in and keeps you online'
    : p.mode === 'until' ? `Paused — resumes in ${until(p.until)}`
    : p.mode === 'session' ? 'Paused until browser restart'
    : 'Off';
}

function render(state) {
  if (!state) return;
  st = state;
  const [color, label, btn] = LABELS[st.status] || LABELS.idle;
  $('status-dot').style.backgroundColor = color;
  $('status-label').textContent = label;
  $('login-btn-text').textContent = btn;
  $('btn-login').disabled = st.status === 'checking';
  $('meta-user').textContent = st.username || 'Not configured';

  const showErr = st.lastError && !['connected', 'paused', 'off_campus'].includes(st.status);
  $('error-box').classList.toggle('hide', !showErr);
  $('error-msg').textContent = showErr ? st.lastError : '';

  $('auto-login-toggle').checked = !st.paused;
  $('toggle-wrap').classList.toggle('off', st.paused);
  $('pause-row').classList.toggle('hide', st.paused);
  tickUi();
}

async function send(msg) {
  try {
    const res = await api.runtime.sendMessage(msg);
    if (res && res.state) render(res.state);
  } catch (e) {
    console.error(e);
  }
}

$('btn-login').addEventListener('click', () => {
  if (st && st.status === 'no_creds') { api.runtime.openOptionsPage(); window.close(); return; }
  render({ ...st, status: 'checking' });
  send({ type: 'force-login' });
});
$('btn-logout').addEventListener('click', () => send({ type: 'logout' }));
$('auto-login-toggle').addEventListener('change', (e) =>
  send({ type: 'set-pause', mode: e.target.checked ? 'off' : 'forever' }));
document.querySelectorAll('.chip').forEach((b) =>
  b.addEventListener('click', () => send({ type: 'set-pause', mode: b.dataset.mode, minutes: Number(b.dataset.min) })));

const openOptions = (e) => { e && e.preventDefault(); api.runtime.openOptionsPage(); window.close(); };
$('btn-settings').addEventListener('click', openOptions);
$('link-options').addEventListener('click', openOptions);

api.runtime.onMessage.addListener((m) => { if (m.type === 'state-changed') render(m.state); });
setInterval(tickUi, 1000);
send({ type: 'get-state' });
