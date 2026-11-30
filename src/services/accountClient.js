import { API_URL } from './apiClient';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const accountsAvailable = Boolean(supabaseUrl && anonKey);
let client;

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

export async function accountSessionToken() {
  if (!accountsAvailable) return undefined;
  try {
    const { auth } = await accountClient();
    const { data } = await auth.getSession();
    return data.session?.access_token;
  } catch {
    return undefined;
  }
}

export async function requestAccount(token, path, { body, method = 'GET', signal } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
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
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Account settings are unavailable right now.');
  return result;
}

export async function saveAccountProfile(token, profile, picture) {
  if (picture) {
    const { avatar } = await requestAccount(token, 'avatar?stage=1', { method: 'PUT', body: picture });
    profile = { ...profile, avatar };
  }
  return requestAccount(token, 'profile', { method: 'PUT', body: profile });
}
