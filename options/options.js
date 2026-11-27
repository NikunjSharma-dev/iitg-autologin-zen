// options/options.js - settings, diagnostics and activity log
import { credentialManager } from '../utils/crypto-utils.js';

const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);
const PORTAL_ORIGIN = 'https://agnigarh.iitg.ac.in:1442/*';
const PROBE_ORIGIN = 'https://connectivitycheck.gstatic.com/*';

function showStatus(text, type = 'info') {
  const el = $('save-status');
  el.className = `status-banner status-${type}`;
  el.textContent = text;
}

// ---------------------------------------------------------------- permissions
async function checkPermissions() {
  const ok = await api.permissions.contains({ origins: [PORTAL_ORIGIN, PROBE_ORIGIN] });
  $('perm-banner').classList.toggle('hide', ok);
  return ok;
}
$('btn-grant').addEventListener('click', async () => {
  // permissions.request must run directly inside the click handler
  const ok = await api.permissions.request({ origins: [PORTAL_ORIGIN, PROBE_ORIGIN] });
  await checkPermissions();
  if (ok) api.runtime.sendMessage({ type: 'force-login' }).catch(() => {});
});

// ---------------------------------------------------------------- password eye
let pwVisible = false;
$('toggle-pw').addEventListener('click', () => {
  pwVisible = !pwVisible;
  $('input-password').type = pwVisible ? 'text' : 'password';
});

// ---------------------------------------------------------------- restore
async function restore() {
  await checkPermissions();
  const { encryptedCreds } = await api.storage.local.get('encryptedCreds');
  if (encryptedCreds) {
    const creds = await credentialManager.decryptCredentials(encryptedCreds);
    if (creds) {
      $('input-username').value = creds.username || '';
      $('input-password').value = creds.password || '';
    } else {
      $('input-username').value = encryptedCreds.username || '';
      showStatus('Your saved password could not be read (this happens after some browser updates with older versions). Please type it again and save.', 'error');
    }
  }
  const res = await api.runtime.sendMessage({ type: 'get-state' });
  if (res && res.state) renderState(res.state);
}

function renderState(st) {
  const s = st.settings;
  $('pref-auto-login').checked = !st.paused;
  $('pref-portal').checked = s.portalAutoSubmit;
  $('pref-notify').checked = s.notify;
  $('pref-renew').checked = s.renewEnabled;
  if (document.activeElement !== $('input-renewal')) $('input-renewal').value = s.renewSeconds;
  if (document.activeElement !== $('input-keepalive')) $('input-keepalive').value = s.keepaliveMinutes;
  $('input-renewal').disabled = !s.renewEnabled;
  renderLog(st.log || []);
}

function renderLog(entries) {
  const box = $('activity');
  box.textContent = '';
  if (!entries.length) {
    box.innerHTML = '<div class="console-line text-muted">No activity yet.</div>';
    return;
  }
  for (const e of entries) {
    const line = document.createElement('div');
    line.className = `console-line console-${e.level === 'error' ? 'error' : 'info'}`;
    line.textContent = `[${new Date(e.t).toLocaleString()}] ${e.msg}`;
    box.appendChild(line);
  }
}

// ---------------------------------------------------------------- credentials
$('form-credentials').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = $('input-username').value.trim().replace(/@iitg\.ac\.in$/i, '');
  const password = $('input-password').value;
  if (!username || !password) return showStatus('Please enter both username and password.', 'error');

  $('btn-save').disabled = true;
  showStatus('Saving and testing…', 'loading');
  try {
    if (!(await checkPermissions())) {
      showStatus('Saved, but the add-on needs permission to reach the portal. Click "Allow access" above.', 'error');
    }
    const container = await credentialManager.encryptCredentials(username, password);
    await api.storage.local.set({ encryptedCreds: container });
    const res = await api.runtime.sendMessage({ type: 'credentials-updated' });
    const status = res && res.state && res.state.status;
    const msgs = {
      connected: ['✓ Saved. You are logged in to the IITG network.', 'success'],
      wrong_credentials: ['Saved, but Agnigarh rejected this username/password. Check for typos.', 'error'],
      off_campus: ['✓ Saved. You are not on the IITG network right now, so it was not tested.', 'info'],
      offline: ['✓ Saved. No network right now, so it was not tested.', 'info'],
      paused: ['✓ Saved. Auto-login is currently off.', 'info'],
    };
    const [text, type] = msgs[status] || [`Saved. Status: ${(res && res.state && res.state.lastError) || status}`, 'info'];
    showStatus(text, type);
    if (res && res.state) renderState(res.state);
  } catch (err) {
    showStatus('Failed to save: ' + err.message, 'error');
  } finally {
    $('btn-save').disabled = false;
  }
});

$('btn-clear').addEventListener('click', async () => {
  if (!confirm('Delete your saved IITG credentials from this browser?')) return;
  await api.storage.local.remove(['encryptedCreds', 'salt']);
  $('input-username').value = '';
  $('input-password').value = '';
  const res = await api.runtime.sendMessage({ type: 'credentials-cleared' });
  if (res && res.state) renderState(res.state);
  showStatus('Credentials deleted.', 'info');
});

// ---------------------------------------------------------------- preferences
async function saveSettings(extra = {}) {
  const res = await api.runtime.sendMessage({
    type: 'save-settings',
    settings: {
      portalAutoSubmit: $('pref-portal').checked,
      notify: $('pref-notify').checked,
      renewEnabled: $('pref-renew').checked,
      renewSeconds: $('input-renewal').value,
      keepaliveMinutes: $('input-keepalive').value,
      ...extra,
    },
  });
  if (res && res.state) renderState(res.state);
  return res;
}

$('pref-auto-login').addEventListener('change', async (e) => {
  const res = await api.runtime.sendMessage({ type: 'set-pause', mode: e.target.checked ? 'off' : 'forever' });
  if (res && res.state) renderState(res.state);
});
['pref-portal', 'pref-notify', 'pref-renew'].forEach((id) => $(id).addEventListener('change', () => saveSettings()));
$('btn-save-prefs').addEventListener('click', async () => {
  await saveSettings();
  showStatus('✓ Preferences saved.', 'success');
});

// ---------------------------------------------------------------- activity log
$('btn-refresh-log').addEventListener('click', restore);
api.runtime.onMessage.addListener((m) => { if (m.type === 'state-changed') renderState(m.state); });

// ---------------------------------------------------------------- diagnostics
function logConsole(msg, type = 'info') {
  const line = document.createElement('div');
  line.className = `console-line console-${type}`;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  $('diag-console').appendChild(line);
  $('diag-console').scrollTop = $('diag-console').scrollHeight;
}

$('btn-test-diag').addEventListener('click', async () => {
  $('btn-test-diag').disabled = true;
  $('diag-console').textContent = '';
  logConsole(`Portal permission: ${(await checkPermissions()) ? 'granted' : 'MISSING (click Allow access above)'}`);

  try {
    const r = await fetch('https://connectivitycheck.gstatic.com/generate_204', { cache: 'no-store' });
    if (r.status === 204) logConsole('✓ Internet is open (HTTP 204).', 'success');
    else logConsole(`⚠ Internet probe got HTTP ${r.status} from ${new URL(r.url).host}: firewall is intercepting.`, 'error');
  } catch (e) {
    logConsole('✗ Internet probe failed: ' + e.message, 'error');
  }

  try {
    const r = await fetch('https://agnigarh.iitg.ac.in:1442/login?', { cache: 'no-store' });
    const html = await r.text();
    logConsole(`✓ Agnigarh portal reachable (HTTP ${r.status}).`, 'success');
    if (/name=["']magic["']/i.test(html)) logConsole('✓ Login form and token found; auto-login can work here.', 'success');
    else logConsole('⚠ Portal page has no login token; the portal layout may have changed.', 'error');
  } catch (e) {
    logConsole('✗ Agnigarh portal unreachable: ' + e.message, 'error');
    logConsole('You are probably not on the IITG campus network (Wi-Fi/LAN).');
  }
  logConsole('Done.');
  $('btn-test-diag').disabled = false;
});

$('version').textContent = `IITG AutoLogin N+ v${api.runtime.getManifest().version}`;
$('shortcut-help').textContent = 'Change them at about:addons → gear → Manage Extension Shortcuts.';

restore();
