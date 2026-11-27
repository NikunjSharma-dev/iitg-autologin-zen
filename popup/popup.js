// popup/popup.js - toolbar popup
const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);

let st = null;
let actions = {};

const openOptions = () => { api.runtime.openOptionsPage(); window.close(); };
const logIn = () => { render({ ...st, status: 'checking', paused: false }); send({ type: 'force-login' }); };
const resume = () => send({ type: 'set-pause', mode: 'off' });
const logOut = () => send({ type: 'logout' });

// status -> tone, label, primary [text, action], secondary [text, action]
const VIEWS = {
  connected:         ['ok', 'Connected', ['Refresh session', logIn], ['Log out', logOut]],
  checking:          ['warn', 'Logging in…', ['Logging in…', null]],
  looping:           ['warn', 'Logins keep repeating', ['Retry now', logIn], ['Run diagnostics', openOptions]],
  wrong_credentials: ['danger', 'Wrong username or password', ['Update credentials', openOptions], ['Retry login', logIn]],
  needs_login:       ['danger', 'Not logged in', ['Log in now', logIn]],
  error:             ['danger', 'Login problem', ['Retry', logIn], ['Run diagnostics', openOptions]],
  offline:           ['off', 'Offline', ['Retry', logIn]],
  off_campus:        ['off', 'Not on IITG network', ['Try anyway', logIn]],
  paused:            ['off', 'Auto-login paused', ['Resume auto-login', resume], ['Log in once', logIn]],
  no_creds:          ['info', 'Set up your account', ['Add credentials', openOptions]],
  idle:              ['warn', 'Checking…', ['Log in now', logIn]],
};

function ago(t) {
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const mmss = `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  return h ? `${h}:${mmss}` : mmss;
}

const viewName = () => {
  if (st.status === 'checking') return 'checking';
  if (st.status === 'no_creds' || !st.hasCreds) return 'no_creds';
  return VIEWS[st.status] ? st.status : 'idle';
};

function show(id, text) {
  $(id).textContent = text || '';
  $(id).classList.toggle('hide', !text);
}

function tickUi() {
  if (!st) return;
  const view = viewName();
  const p = st.pause || {};
  let count = '', caption = '', body = '';

  if (view === 'connected') {
    if (st.settings.renewEnabled && st.nextRenewAt) {
      count = clock(st.nextRenewAt - Date.now());
      caption = 'until session renewal';
    } else if (st.lastLoginAt) {
      count = clock(Date.now() - st.lastLoginAt);
      caption = 'since last login';
    }
  } else if (view === 'paused') {
    if (p.mode === 'until') { count = clock(p.until - Date.now()); caption = 'until it resumes'; }
    else body = p.mode === 'session' ? 'Paused until the browser restarts.' : 'Turned off until you turn it on again.';
  } else if (view === 'no_creds') {
    body = 'Add your IITG username and password to start. They are sent only to the campus portal.';
  } else if (['looping', 'wrong_credentials', 'needs_login', 'error', 'offline'].includes(view)) {
    body = st.lastError;
  }
  show('countdown', count);
  show('caption', caption);
  show('body-text', body);
  $('meta-check').textContent = st.lastCheckAt ? `Checked ${ago(st.lastCheckAt)}` : '';
}

function render(state) {
  if (!state) return;
  st = state;
  const view = viewName();
  const [tone, label, primary, secondary] = VIEWS[view];
  $('status').dataset.tone = tone;
  $('status-label').textContent = label;
  $('btn-primary').textContent = primary[0];
  $('btn-primary').disabled = !primary[1];
  show('btn-secondary', secondary && secondary[0]);
  actions = { primary: primary[1], secondary: secondary && secondary[1] };

  $('auto-card').classList.toggle('hide', view === 'no_creds');
  $('details').classList.toggle('hide', view === 'no_creds');
  $('auto-login-toggle').checked = !st.paused;
  $('toggle-sub').textContent = st.paused ? 'Off for now' : 'Keeps you online';
  $('btn-pause').textContent = st.paused ? 'Change ▾' : 'Pause ▾';
  $('meta-user').textContent = st.username || '';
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

function setMenu(open) {
  $('pause-menu').classList.toggle('hide', !open);
  $('btn-pause').setAttribute('aria-expanded', String(open));
}

$('btn-primary').addEventListener('click', () => actions.primary && actions.primary());
$('btn-secondary').addEventListener('click', () => actions.secondary && actions.secondary());
$('btn-settings').addEventListener('click', openOptions);
$('btn-pause').addEventListener('click', () => setMenu($('pause-menu').classList.contains('hide')));
$('auto-login-toggle').addEventListener('change', (e) =>
  send({ type: 'set-pause', mode: e.target.checked ? 'off' : 'forever' }));
document.querySelectorAll('#pause-menu button').forEach((b) =>
  b.addEventListener('click', () => { setMenu(false); send({ type: 'set-pause', mode: b.dataset.mode, minutes: Number(b.dataset.min) }); }));

api.runtime.onMessage.addListener((m) => { if (m.type === 'state-changed') render(m.state); });
setInterval(tickUi, 1000);
send({ type: 'get-state' });
