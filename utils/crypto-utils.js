// utils/crypto-utils.js - AES-GCM credential storage.
//
// v3: the key is 256 random bits generated once per profile and kept in
// storage.local. The old v2 key was derived from navigator.userAgent, which
// changes on every Zen/Firefox update and made saved passwords undecryptable.
// v2 data is still readable via the legacy fallback and is re-encrypted with
// the new key on first successful read.
//
// Honest scope: the key lives next to the ciphertext, so this keeps the password
// out of plain sight in the profile files; it is not protection against someone
// who has full access to your browser profile.

const api = typeof browser !== 'undefined' ? browser : chrome;
const IV_LEN = 12;

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function getKey() {
  let { credKey } = await api.storage.local.get('credKey');
  if (!credKey) {
    credKey = toB64(crypto.getRandomValues(new Uint8Array(32)));
    await api.storage.local.set({ credKey });
  }
  return crypto.subtle.importKey('raw', fromB64(credKey), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// v2 key derivation (extension id + user agent + stored salt, PBKDF2 100k).
async function getLegacyKey() {
  const { salt } = await api.storage.local.get('salt');
  if (!salt) return null;
  const enc = new TextEncoder();
  const base = await crypto.subtle.digest('SHA-256', enc.encode(api.runtime.id + (navigator.userAgent || 'zen-browser')));
  const material = await crypto.subtle.importKey('raw', base, { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: new Uint8Array(salt), iterations: 100000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
}

async function decryptWith(key, data) {
  const combined = fromB64(data);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: combined.slice(0, IV_LEN) },
    key,
    combined.slice(IV_LEN)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

export const credentialManager = {
  async encryptCredentials(username, password) {
    if (!username || !password) throw new Error('Username and password are required');
    const key = await getKey();
    const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
    const payload = new TextEncoder().encode(JSON.stringify({ username: username.trim(), password }));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload));
    const combined = new Uint8Array(IV_LEN + cipher.length);
    combined.set(iv);
    combined.set(cipher, IV_LEN);
    return { v: 3, data: toB64(combined), username: username.trim(), updatedAt: Date.now() };
  },

  async decryptCredentials(container) {
    if (!container || !container.data) return null;
    if (container.v === 3) {
      try {
        return await decryptWith(await getKey(), container.data);
      } catch (e) {
        console.error('[IITG AutoLogin] Decryption failed:', e);
        return null;
      }
    }
    // v2 container: try the legacy key, then migrate.
    try {
      const legacy = await getLegacyKey();
      if (!legacy) return null;
      const creds = await decryptWith(legacy, container.data);
      const upgraded = await this.encryptCredentials(creds.username, creds.password);
      await api.storage.local.set({ encryptedCreds: upgraded });
      await api.storage.local.remove('salt');
      return creds;
    } catch (e) {
      console.warn('[IITG AutoLogin] Legacy credentials could not be decrypted (browser was probably updated). Please re-enter them.');
      return null;
    }
  },
};
