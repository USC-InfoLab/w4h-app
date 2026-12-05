/**
 * Chrome/Edge password manager helpers for the SPA login form.
 * Safari still uses the native Save Password / AutoFill UI.
 *
 * In DEV only we also keep a per-email map in localStorage so signing in as
 * admin does not wipe the password remembered for another account. Production
 * builds never write that map (passwords stay in the browser credential store).
 */

const DEV_VAULT_KEY = 'w4h.devLoginVault';

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isDevVaultEnabled() {
  return Boolean(import.meta.env.DEV);
}

function readDevVault() {
  if (!isDevVaultEnabled()) return {};
  try {
    const raw = localStorage.getItem(DEV_VAULT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeDevVault(map) {
  if (!isDevVaultEnabled()) return;
  try {
    localStorage.setItem(DEV_VAULT_KEY, JSON.stringify(map));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Remember password for this email only (DEV). Other emails are left alone. */
export function rememberDevLoginPassword(email, password) {
  if (!isDevVaultEnabled()) return;
  const id = normalizeEmail(email);
  if (!id || password == null || password === '') return;
  const map = readDevVault();
  map[id] = String(password);
  writeDevVault(map);
}

/** Look up a previously remembered DEV password for this email. */
export function lookupDevLoginPassword(email) {
  if (!isDevVaultEnabled()) return '';
  const id = normalizeEmail(email);
  if (!id) return '';
  const value = readDevVault()[id];
  return value == null ? '' : String(value);
}

export async function storeLoginCredential(email, password) {
  const id = String(email || '').trim();
  if (!id || password == null || password === '') return;
  rememberDevLoginPassword(id, password);
  try {
    if (typeof PasswordCredential === 'undefined' || !navigator.credentials?.store) return;
    await navigator.credentials.store(new PasswordCredential({ id, password: String(password), name: id }));
  } catch {
    // User or browser declined.
  }
}

export async function getLoginCredential() {
  try {
    if (!navigator.credentials?.get) return null;
    const cred = await navigator.credentials.get({
      password: true,
      mediation: 'optional',
    });
    if (!cred || !('password' in cred)) return null;
    const id = String(cred.id || '').trim();
    const password = cred.password == null ? '' : String(cred.password);
    if (!id && !password) return null;
    return { email: id, password };
  } catch {
    return null;
  }
}
