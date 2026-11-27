// background.js - IITG Agnigarh (FortiGate) auto-login for Zen / Firefox. v3.
//
// Flow (verified against the live portal):
//   GET  /login?            -> HTML form with hidden "magic" + "4Tredir"
//   POST /                  -> success: page that points to /keepalive?<token>
//                              failure: "Firewall authentication failed"
//   GET  /keepalive?<token> -> keeps the session alive
//   GET  /logout?<token>    -> ends the session
//
// Firefox MV3 background scripts are suspended when idle, so every listener is
// registered synchronously at top level and all state is kept in storage.

import { credentialManager } from './utils/crypto-utils.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

const PORTAL = 'https://agnigarh.iitg.ac.in:1442';
const LOGIN_URL = `${PORTAL}/login?`;
const PROBE_URL = 'https://connectivitycheck.gstatic.com/generate_204';

const DEFAULT_SETTINGS = {
  renewEnabled: true,     // proactive re-login before the 30-min hard cutoff
  renewSeconds: 1750,
  keepaliveMinutes: 5,    // ping /keepalive?<token> this often
  notify: true,           // desktop notifications for failures / state changes
  portalAutoSubmit: true, // log in automatically when the portal page is opened in a tab
};

const DEFAULT_RT = {
  status: 'idle', // idle|checking|connected|needs_login|wrong_credentials|off_campus|offline|no_creds|paused|error
  lastLoginAt: null,
  nextRenewAt: null,
  token: null,
  lastKeepaliveAt: null,
  lastCheckAt: null,
  lastError: null,
  username: null,
  authFailedFor: null, // updatedAt of the credentials that were rejected
  recentLogins: [],    // times of recent automatic logins, for loop detection
  loopUntil: null,     // automatic login is held back until this time
};

// This many automatic logins inside the window means something is wrong.
const LOOP_COUNT = 3;
const LOOP_WINDOW_MS = 5 * 60000;
const LOOP_COOLDOWN_MS = 10 * 60000;
const PROBE_RETRY_MS = 2000;

let busy = null; // in-flight login promise (single-flight)

// --------------------------------------------------------------------------
// Storage helpers
// --------------------------------------------------------------------------

async function getAll() {
  const s = await api.storage.local.get(['settings', 'pause', 'rt', 'encryptedCreds']);
  return {
    settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) },
    pause: s.pause || { mode: 'off', until: null },
    rt: { ...DEFAULT_RT, ...(s.rt || {}) },
    creds: s.encryptedCreds || null,
  };
}

async function setRt(patch) {
  const { rt } = await getAll();
  const next = { ...rt, ...patch };
  await api.storage.local.set({ rt: next });
  await refreshBadge();
  return next;
}

async function log(msg, level = 'info') {
  const { log: entries = [] } = await api.storage.local.get('log');
  entries.unshift({ t: Date.now(), msg, level });
  await api.storage.local.set({ log: entries.slice(0, 60) });
  console[level === 'error' ? 'warn' : 'log']('[IITG AutoLogin]', msg);
}

function isPaused(pause) {
  if (!pause || pause.mode === 'off') return false;
  if (pause.mode === 'until') return pause.until && pause.until > Date.now();
  return true; // 'forever' | 'session'
}

async function publicState() {
  const { settings, pause, rt, creds } = await getAll();
  const { log: entries = [] } = await api.storage.local.get('log');
  const paused = isPaused(pause);
  return {
    ...rt,
    token: rt.token ? true : false, // don't leak the token to UI pages
    status: paused ? 'paused' : rt.status,
    paused,
    pause,
    settings,
    hasCreds: Boolean(creds),
    username: (creds && creds.username) || rt.username,
    log: entries.slice(0, 20),
  };
}

// --------------------------------------------------------------------------
// Network primitives
// --------------------------------------------------------------------------

async function timedFetch(url, opts = {}, ms = 6000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { cache: 'no-store', credentials: 'omit', ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

// true = open internet, false = blocked / intercepted / offline
async function internetOpen() {
  try {
    const r = await timedFetch(PROBE_URL, {}, 4000);
    return r.status === 204 && r.url.startsWith('https://connectivitycheck.gstatic.com/');
  } catch {
    return false;
  }
}

// One slow or dropped request must not trigger a login, so a failure is retried.
async function internetOpenConfirmed() {
  if (await internetOpen()) return true;
  await new Promise((resolve) => setTimeout(resolve, PROBE_RETRY_MS));
  return internetOpen();
}

// Automatic login because the internet looks blocked, with loop protection.
async function autoLogin() {
  const { settings, rt } = await getAll();
  const now = Date.now();
  if (rt.loopUntil && now < rt.loopUntil) return;

  await log('Internet blocked, logging in.');
  await login();

  const { rt: after } = await getAll();
  if (after.status !== 'connected') return;
  const recent = [...after.recentLogins.filter((t) => now - t < LOOP_WINDOW_MS), now];
  if (recent.length < LOOP_COUNT) {
    await setRt({ recentLogins: recent, loopUntil: null });
    return;
  }
  const message = `Logged in ${LOOP_COUNT} times within 5 minutes. Automatic login is held for 10 minutes. Run diagnostics in Settings.`;
  await setRt({ status: 'looping', recentLogins: [], loopUntil: now + LOOP_COOLDOWN_MS, lastError: message });
  await log('Repeated logins detected; holding automatic login for 10 minutes.', 'error');
  if (settings.notify) notify('IITG login keeps repeating', message);
}

function parseForm(html) {
  const pick = (name) => {
    const re1 = new RegExp(`name=["']${name}["'][^>]*value=["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`value=["']([^"']*)["'][^>]*name=["']${name}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    return m ? m[1] : null;
  };
  return { magic: pick('magic'), redir: pick('4Tredir') };
}

function parseToken(html) {
  const m = html.match(/keepalive\?([0-9a-zA-Z]+)/);
  return m ? m[1] : null;
}

async function fetchPortalForm() {
  const r = await timedFetch(LOGIN_URL);
  const html = await r.text();
  return { html, ...parseForm(html) };
}

async function portalLogout(token) {
  if (!token) return;
  try {
    await timedFetch(`${PORTAL}/logout?${token}`);
  } catch {}
}

// --------------------------------------------------------------------------
// Login
// --------------------------------------------------------------------------

async function doLogin({ renew = false } = {}) {
  const { settings, rt, creds: container } = await getAll();
  const creds = await credentialManager.decryptCredentials(container);
  if (!creds || !creds.username || !creds.password) {
    await setRt({ status: 'no_creds', lastError: 'Saved credentials could not be read. Please re-enter them in Settings.' });
    return;
  }

  await setRt({ status: 'checking', lastError: null, username: creds.username });

  if (renew && rt.token) {
    await log('Renewing session before the 30-minute cutoff (logout + login).');
    await portalLogout(rt.token);
  }

  let form;
  try {
    form = await fetchPortalForm();
  } catch {
    const online = await internetOpen();
    await setRt(
      online
        ? { status: 'off_campus', lastError: null, token: null }
        : { status: 'offline', lastError: 'No network, and the Agnigarh portal is unreachable.' }
    );
    return;
  }

  if (!form.magic) {
    await setRt({ status: 'error', lastError: 'Portal page did not contain a login token (magic). The portal may have changed.' });
    await log('Login token (magic) missing from portal page.', 'error');
    return;
  }

  const body = new URLSearchParams({
    '4Tredir': form.redir || LOGIN_URL,
    magic: form.magic,
    username: creds.username,
    password: creds.password,
  });

  let html = '';
  let res;
  try {
    res = await timedFetch(`${PORTAL}/`, {
      method: 'POST',
      body: body.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }, 10000);
    html = await res.text();
  } catch (e) {
    await setRt({ status: 'error', lastError: `Login request failed: ${e.message}` });
    return;
  }

  if (/Firewall authentication failed|Authentication Failed|Invalid username or password/i.test(html)) {
    await setRt({ status: 'wrong_credentials', authFailedFor: container.updatedAt, token: null,
      lastError: 'Agnigarh rejected the username or password. Auto-retry is stopped until you update them.' });
    await log(`Login rejected for ${creds.username}.`, 'error');
    if (settings.notify) notify('IITG login failed', 'Username or password was rejected. Click to update them.');
    return;
  }

  if (/concurrent|limit reached|user limit|too many/i.test(html) && !parseToken(html)) {
    await setRt({ status: 'error', lastError: 'Portal says your account is logged in on too many devices. Log out elsewhere and retry.' });
    await log('Concurrent session limit reached.', 'error');
    if (settings.notify) notify('IITG login blocked', 'Too many devices logged in with this account.');
    return;
  }

  const token = parseToken(html) || parseToken(res.url || '');
  const online = token ? true : await internetOpen();

  if (token || online) {
    const now = Date.now();
    const nextRenewAt = settings.renewEnabled ? now + settings.renewSeconds * 1000 : null;
    await setRt({ status: 'connected', lastLoginAt: now, nextRenewAt, token: token || rt.token,
      lastKeepaliveAt: now, lastError: null, authFailedFor: null });
    if (nextRenewAt) api.alarms.create('renew', { when: nextRenewAt });
    await log(renew ? 'Session renewed.' : `Logged in as ${creds.username}.`);
    return;
  }

  await setRt({ status: 'needs_login', lastError: 'Portal gave an unexpected response. Will retry in a minute.' });
  await log('Unexpected response after login POST.', 'error');
}

function login(opts) {
  if (!busy) busy = doLogin(opts).catch(async (e) => {
    await setRt({ status: 'error', lastError: e.message });
  }).finally(() => { busy = null; });
  return busy;
}

// --------------------------------------------------------------------------
// Periodic check
// --------------------------------------------------------------------------

async function tick({ manual = false } = {}) {
  if (busy) return busy;
  const { settings, pause, rt, creds } = await getAll();

  // Expired timed pause -> resume
  if (pause.mode === 'until' && !isPaused(pause)) {
    await api.storage.local.set({ pause: { mode: 'off', until: null } });
    await log('Pause ended, auto-login resumed.');
  } else if (isPaused(pause) && !manual) {
    await refreshBadge();
    return;
  }

  if (!creds) {
    await setRt({ status: 'no_creds', lastError: 'Add your IITG username and password in Settings.' });
    return;
  }

  // Don't hammer the portal (and risk an account lock) with a known-bad password.
  if (!manual && rt.status === 'wrong_credentials' && rt.authFailedFor === creds.updatedAt) return;

  // A manual action clears the loop hold.
  await setRt(manual ? { lastCheckAt: Date.now(), recentLogins: [], loopUntil: null } : { lastCheckAt: Date.now() });

  const now = Date.now();
  const renewDue = settings.renewEnabled && rt.lastLoginAt && rt.token &&
    now - rt.lastLoginAt >= settings.renewSeconds * 1000;

  const online = await internetOpenConfirmed();

  if (online && !renewDue && !manual) {
    // Keepalive with the session token
    if (rt.token && (!rt.lastKeepaliveAt || now - rt.lastKeepaliveAt >= settings.keepaliveMinutes * 60000)) {
      try {
        const r = await timedFetch(`${PORTAL}/keepalive?${rt.token}`);
        const html = await r.text();
        if (parseForm(html).magic) {
          await log('Keepalive says session ended; logging in again.');
          await setRt({ token: null });
          return login();
        }
        await setRt({ lastKeepaliveAt: now });
      } catch {
        // portal unreachable while internet is open -> not on campus
        await setRt({ status: 'off_campus', token: null, lastError: null });
        return;
      }
    }
    if (rt.status !== 'connected' && rt.status !== 'off_campus') {
      // Internet is open; decide whether we're on campus (portal reachable) or elsewhere.
      let onCampus = Boolean(rt.token);
      if (!onCampus) {
        try { await timedFetch(LOGIN_URL, {}, 3000); onCampus = true; } catch {}
      }
      await setRt({ status: onCampus ? 'connected' : 'off_campus', lastError: null });
    } else {
      await refreshBadge();
    }
    return;
  }

  if (!online && !manual && !renewDue) return autoLogin();
  return login({ renew: renewDue || (manual && online && !!rt.token && settings.renewEnabled) });
}

// --------------------------------------------------------------------------
// Pause / disable
// --------------------------------------------------------------------------

async function setPause(mode, minutes) {
  let pause = { mode: 'off', until: null };
  if (mode === 'until') pause = { mode: 'until', until: Date.now() + minutes * 60000 };
  else if (mode === 'forever' || mode === 'session') pause = { mode, until: null };

  await api.storage.local.set({ pause });
  api.alarms.clear('unpause');
  if (pause.mode === 'until') api.alarms.create('unpause', { when: pause.until });

  const label = { off: 'Auto-login turned ON.', forever: 'Auto-login turned OFF.',
    session: 'Auto-login paused until browser restart.', until: `Auto-login paused for ${minutes} min.` }[pause.mode];
  await log(label);

  if (pause.mode === 'off') await tick({ manual: true });
  else await refreshBadge();
}

// --------------------------------------------------------------------------
// Badge / icon / notifications
// --------------------------------------------------------------------------

const BADGES = {
  connected:         ['', '#10b981', 'icons/icon_active2.png', 'Connected'],
  checking:          ['…', '#f59e0b', 'icons/icon-128.png', 'Logging in…'],
  wrong_credentials: ['ERR', '#ef4444', 'icons/icon-warning-48.png', 'Wrong username/password'],
  needs_login:       ['!', '#ef4444', 'icons/icon_logged_out.png', 'Not logged in'],
  error:             ['!', '#ef4444', 'icons/icon-warning-48.png', 'Error'],
  looping:           ['!', '#f59e0b', 'icons/icon-warning-48.png', 'Repeated logins'],
  offline:           ['', '#6b7280', 'icons/icon-offline-48.png', 'Offline'],
  off_campus:        ['', '#6b7280', 'icons/icon-128.png', 'Not on IITG network'],
  no_creds:          ['SET', '#3b82f6', 'icons/icon_no_creds.png', 'Set up credentials'],
  paused:            ['OFF', '#6b7280', 'icons/icon-offline-48.png', 'Auto-login off'],
  idle:              ['', '#6b7280', 'icons/icon-128.png', ''],
};

async function refreshBadge() {
  const st = await publicState();
  const [text, color, path, title] = BADGES[st.status] || BADGES.idle;
  try {
    await api.action.setBadgeText({ text });
    await api.action.setBadgeBackgroundColor({ color });
    await api.action.setIcon({ path });
    await api.action.setTitle({ title: `IITG AutoLogin N+ — ${title}` });
  } catch {}
  api.runtime.sendMessage({ type: 'state-changed', state: st }).catch(() => {});
}

function notify(title, message) {
  api.notifications.create('iitg-autologin', { type: 'basic', iconUrl: 'icons/icon-128.png', title, message });
}

// --------------------------------------------------------------------------
// Top-level listeners (must be synchronous for event pages)
// --------------------------------------------------------------------------

function ensureTickAlarm() {
  api.alarms.get('tick').then((a) => {
    if (!a) api.alarms.create('tick', { periodInMinutes: 1, delayInMinutes: 0.05 });
  });
}

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'tick' || alarm.name === 'renew' || alarm.name === 'unpause') return tick();
});

api.runtime.onStartup.addListener(async () => {
  const { pause } = await getAll();
  if (pause.mode === 'session') {
    await api.storage.local.set({ pause: { mode: 'off', until: null } });
    await log('Browser restarted, auto-login resumed.');
  }
  ensureTickAlarm();
  tick();
});

api.runtime.onInstalled.addListener(async ({ reason }) => {
  ensureTickAlarm();
  const granted = await api.permissions.contains({ origins: ['https://agnigarh.iitg.ac.in:1442/*'] });
  const { encryptedCreds } = await api.storage.local.get('encryptedCreds');
  if (reason === 'install' || !granted || !encryptedCreds) api.runtime.openOptionsPage();
  await log(reason === 'install' ? 'Installed.' : `Updated to v${api.runtime.getManifest().version}.`);
  tick();
});

api.commands.onCommand.addListener(async (cmd) => {
  if (cmd === 'toggle-autologin') {
    const { pause } = await getAll();
    await setPause(isPaused(pause) ? 'off' : 'forever');
    const st = await publicState();
    notify('IITG AutoLogin N+', st.paused ? 'Auto-login is OFF' : 'Auto-login is ON');
  } else if (cmd === 'login-now') {
    await tick({ manual: true });
  }
});

api.notifications.onClicked.addListener((id) => {
  if (id === 'iitg-autologin') api.runtime.openOptionsPage();
});

// Network came back (Wi-Fi reconnect, wake from sleep)
self.addEventListener('online', () => setTimeout(() => tick(), 1500));

api.runtime.onMessage.addListener((msg, sender) => {
  switch (msg && msg.type) {
    case 'get-state':
      return publicState().then((state) => ({ state }));

    case 'force-login':
      return tick({ manual: true }).then(publicState).then((state) => ({ state }));

    case 'logout':
      return (async () => {
        const { rt } = await getAll();
        await portalLogout(rt.token);
        api.alarms.clear('renew');
        await setRt({ status: 'needs_login', token: null, lastLoginAt: null, nextRenewAt: null, lastError: 'Logged out.' });
        // Logging out while auto-login is on would immediately log back in; pause until restart.
        const { pause } = await getAll();
        if (!isPaused(pause)) await setPause('session');
        await log('Logged out manually.');
        return { state: await publicState() };
      })();

    case 'set-pause':
      return setPause(msg.mode, msg.minutes).then(publicState).then((state) => ({ state }));

    case 'credentials-updated':
      return setRt({ authFailedFor: null })
        .then(() => tick({ manual: true }))
        .then(publicState)
        .then((state) => ({ state }));

    case 'credentials-cleared':
      return setRt({ ...DEFAULT_RT, status: 'no_creds' }).then(publicState).then((state) => ({ state }));

    case 'save-settings':
      return (async () => {
        const { settings, rt } = await getAll();
        const next = { ...settings, ...msg.settings };
        next.renewSeconds = Math.min(1790, Math.max(300, parseInt(next.renewSeconds, 10) || 1750));
        next.keepaliveMinutes = Math.min(25, Math.max(1, parseInt(next.keepaliveMinutes, 10) || 5));
        await api.storage.local.set({ settings: next });
        api.alarms.clear('renew');
        const nextRenewAt = next.renewEnabled && rt.lastLoginAt ? rt.lastLoginAt + next.renewSeconds * 1000 : null;
        if (nextRenewAt) api.alarms.create('renew', { when: Math.max(Date.now() + 1000, nextRenewAt) });
        await setRt({ nextRenewAt });
        return { state: await publicState() };
      })();

    case 'portal-page':
      // Content script on the Agnigarh page asks whether to auto-log-in.
      return (async () => {
        const { settings, pause, rt, creds } = await getAll();
        if (!settings.portalAutoSubmit || isPaused(pause) || !creds) return { action: 'none', reason: 'disabled' };
        if (rt.status === 'wrong_credentials' && rt.authFailedFor === creds.updatedAt) return { action: 'none', reason: 'bad-creds' };
        if (await internetOpenConfirmed()) return { action: 'none', reason: 'online' };
        await login();
        const after = await getAll();
        if (after.rt.status === 'connected') {
          const ok = typeof msg.redir === 'string' && /^https?:\/\//i.test(msg.redir) && !msg.redir.startsWith(PORTAL);
          return { action: 'redirect', url: ok ? msg.redir : null };
        }
        return { action: 'failed', error: after.rt.lastError };
      })();
  }
  return false;
});

ensureTickAlarm();
refreshBadge();
