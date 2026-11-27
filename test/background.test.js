// Runs background.js against a fake browser and a fake portal (synthetic pages).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = {};
const on = {};
const event = (name) => ({ addListener: (fn) => { on[name] = fn; } });
const noop = async () => {};
globalThis.browser = {
  storage: { local: {
    get: async (keys) => structuredClone(Object.fromEntries([keys].flat().map((k) => [k, store[k]]))),
    set: async (obj) => { Object.assign(store, structuredClone(obj)); },
  } },
  alarms: { get: async () => ({}), create() {}, clear() {}, onAlarm: event('alarm') },
  runtime: { sendMessage: noop, openOptionsPage() {}, onStartup: event('startup'),
    onInstalled: event('installed'), onMessage: event('message') },
  action: { setBadgeText: noop, setBadgeBackgroundColor: noop, setIcon: noop, setTitle: noop },
  notifications: { create() {}, onClicked: event('click') },
  commands: { onCommand: event('command') },
  permissions: { contains: async () => true },
};
globalThis.self = { addEventListener() {} };

let probes = []; // queued probe results, true = online
let probeDefault = true;
let logins = 0;
globalThis.fetch = async (url, opts = {}) => {
  if (url.includes('generate_204')) {
    if (!(probes.length ? probes.shift() : probeDefault)) throw new Error('blocked');
    return { status: 204, url };
  }
  if (opts.method === 'POST') { logins++; return { url, text: async () => 'keepalive?abc123' }; }
  return { url, text: async () => '<input name="magic" value="m"><input name="4Tredir" value="r">' };
};

const { credentialManager } = await import('../utils/crypto-utils.js');
store.encryptedCreds = await credentialManager.encryptCredentials('test.user', 'not-a-real-password');
await import('../background.js');
const tick = () => on.alarm({ name: 'tick' });
const reset = () => { delete store.rt; delete store.log; probes = []; probeDefault = true; logins = 0; };

test('online: no login', async () => {
  reset(); await tick();
  assert.equal(logins, 0);
});

test('one failed check is retried, not acted on', async () => {
  reset(); probes = [false, true]; await tick();
  assert.equal(logins, 0);
});

test('two failed checks log in', async () => {
  reset(); probes = [false, false]; await tick();
  assert.equal(logins, 1);
  assert.equal(store.rt.status, 'connected');
});

test('repeating logins are held, and a manual action clears the hold', async () => {
  reset(); probeDefault = false;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(store.rt.status, 'looping');
  await tick();
  assert.equal(logins, 3);
  const reply = await on.message({ type: 'force-login' });
  assert.equal(reply.state.status, 'connected');
  assert.equal(logins, 4);
  assert.equal(store.rt.loopUntil, null);
});

test('manifest permissions cover the addresses in the code', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const allowed = JSON.parse(read('manifest.json')).host_permissions.map((p) => p.replace('/*', ''));
  for (const file of ['background.js', 'options/options.js']) {
    for (const [, origin] of read(file).matchAll(/'(https?:\/\/[a-z0-9.:-]+)\/[^'*]*'/g)) {
      assert.ok(allowed.includes(origin), `${file}: ${origin} is not in host_permissions`);
    }
  }
});
