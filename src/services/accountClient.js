import { API_URL } from './apiClient';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const accountsAvailable = Boolean(supabaseUrl && anonKey);
let client;
const profileChanged = 'duet:account-profile-changed';

// Only skip loading the auth SDK when a public visitor cannot have a session.
// A storage hint is never used as proof of identity.
export function mayHaveSession() {
  if (!accountsAvailable) return false;
  if (client || location.search || /access_token|error=/.test(location.hash)) return true;
  try {
    const project = new URL(supabaseUrl).hostname.split('.')[0];
    return Boolean(localStorage.getItem('sb-' + project + '-auth-token'));
  } catch { return true; }
}

export function accountClient() {
  if (!accountsAvailable) return null;
  client ??= import('@supabase/supabase-js').then(({ createClient }) => {
    let storage;
    try { storage = globalThis.localStorage; } catch { /* Storage can be blocked by the browser. */ }
    return createClient(supabaseUrl, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage },
    });
  }).catch((error) => {
    client = undefined;
    throw error;
  });
  return client;
}

export async function accountSessionToken(accountId) {
  if (!mayHaveSession()) return undefined;
  try {
    const { auth } = await accountClient();
    const { data } = await auth.getSession();
    if (accountId && data.session?.user.id !== accountId) return undefined;
    return data.session?.access_token;
  } catch {
    return undefined;
  }
}

export function onAccountProfileSaved(listener, { includeCurrentTab = true } = {}) {
  const sameTab = (event) => listener(event.detail);
  const otherTab = (event) => {
    if (event.key !== profileChanged || !event.newValue) return;
    try { listener(JSON.parse(event.newValue)?.accountId); } catch { /* Ignore invalid storage entries. */ }
  };
  if (includeCurrentTab) window.addEventListener(profileChanged, sameTab);
  window.addEventListener('storage', otherTab);
  return () => {
    window.removeEventListener(profileChanged, sameTab);
    window.removeEventListener('storage', otherTab);
  };
}

export async function requestAccount(token, path, { body, method = 'GET', signal, clientKey } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (clientKey) headers['Idempotency-Key'] = clientKey;
  if (body instanceof Blob) headers['Content-Type'] = body.type;
  else if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${API_URL}/api/account/${path}`, {
      method, headers, signal, body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(body instanceof Blob
      ? 'Couldn’t reach Duet to upload your picture. Try saving again.'
      : 'Couldn’t reach Duet account settings. Try again.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Account settings are unavailable right now.');
  return result;
}

export async function saveAccountProfile(token, profile, picture) {
  if (picture) {
    const { avatar } = await requestAccount(token, 'avatar?stage=1', { method: 'PUT', body: picture });
    profile = { ...profile, avatar };
  }
  const result = await requestAccount(token, 'profile', { method: 'PUT', body: profile });
  // Own-profile caches must not serve the pre-save copy after the
  // reload to /profile: drop the account-profile cache and the
  // persistent community /me + /profiles/* copies (they refetch).
  try {
    if (result.accountId) localStorage.removeItem('duet-profile-cache-' + result.accountId);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith('duet-cache-') && /:(\/me|\/profiles\/)/.test(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch { /* storage unavailable */ }
  if (result.accountId) {
    try { localStorage.setItem(profileChanged, JSON.stringify({ accountId: result.accountId, change: crypto.randomUUID() })); } catch { /* Same-tab notifications still work. */ }
    window.dispatchEvent(new CustomEvent(profileChanged, { detail: result.accountId }));
  }
  return result;
}
