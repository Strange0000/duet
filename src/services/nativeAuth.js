import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { accountClient } from './accountClient';

// Deep link Supabase redirects to after Google sign-in in the Android app.
// Must also be added in Supabase dashboard -> Authentication -> URL
// Configuration -> Redirect URLs, or Supabase falls back to the Site URL
// (the website) and the session never reaches the app.
export const NATIVE_AUTH_REDIRECT = 'in.sumitjaiswal.duet://auth-callback';

// A PKCE reset link returns only ?code=... — nothing in the callback says
// "recovery", and exchanging the code then reloading loses Supabase's
// PASSWORD_RECOVERY event. Remember that a reset was requested on this
// device so the callback can land on the set-new-password form. The
// marker is cleared by Google sign-in / sign-up (their codes are not
// recovery) and expires with the reset link itself.
export const PASSWORD_RECOVERY_PENDING_KEY = 'duet-password-recovery-pending';
const PASSWORD_RECOVERY_PENDING_MS = 2 * 60 * 60 * 1000;

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function markPasswordRecoveryPending(storage = defaultStorage(), now = Date.now()) {
  try { storage?.setItem(PASSWORD_RECOVERY_PENDING_KEY, String(now)); } catch { /* storage unavailable */ }
}

export function clearPasswordRecoveryPending(storage = defaultStorage()) {
  try { storage?.removeItem(PASSWORD_RECOVERY_PENDING_KEY); } catch { /* storage unavailable */ }
}

export function hasPasswordRecoveryPending(storage = defaultStorage(), now = Date.now()) {
  try {
    const started = Number(storage?.getItem(PASSWORD_RECOVERY_PENDING_KEY));
    return Number.isFinite(started) && started > 0
      && now - started >= 0 && now - started <= PASSWORD_RECOVERY_PENDING_MS;
  } catch { return false; }
}

export function consumePasswordRecoveryPending(storage = defaultStorage(), now = Date.now()) {
  try {
    const pending = hasPasswordRecoveryPending(storage, now);
    clearPasswordRecoveryPending(storage);
    return pending;
  } catch { return false; }
}

// Parse an incoming deep link. Returns null for anything that is not our
// auth callback, so unrelated links are ignored.
export function parseAuthCallback(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  // Accept the desktop scheme too, so a duet:// callback that lands in the
  // Android app (or a future manifest entry) still completes sign-in.
  if (!['in.sumitjaiswal.duet:', 'duet:'].includes(url.protocol) || url.hostname !== 'auth-callback') return null;
  const query = url.searchParams;
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const error = query.get('error_code') || hash.get('error_code') || query.get('error') || hash.get('error');
  if (error) return { type: 'error', error };
  const recovery = hash.get('type') === 'recovery' || query.get('type') === 'recovery';
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  if (accessToken && refreshToken) {
    return { type: 'session', accessToken, refreshToken, recovery };
  }
  const code = query.get('code');
  if (code) return { type: 'code', code, recovery };
  return { type: 'error', error: 'missing_session' };
}

// Handle one auth-callback deep link: store the session, close the Custom
// Tab, and land in the lobby (/studio). Dependencies are injectable for tests.
export async function handleAuthCallback(rawUrl, deps = {}) {
  const parsed = parseAuthCallback(rawUrl);
  if (!parsed) return false;
  const closeBrowser = deps.closeBrowser ?? (() => Browser.close());
  const navigate = deps.navigate ?? ((path) => window.location.replace(path));
  try { await closeBrowser(); } catch { /* Tab may already be closed (cold start). */ }
  if (parsed.type === 'error') {
    // Reuse the web account-return error handling in App.jsx.
    navigate(`/?error_code=${encodeURIComponent(parsed.error)}`);
    return true;
  }
  try {
    const auth = deps.auth ?? (await accountClient())?.auth;
    if (!auth) throw new Error('Accounts are unavailable.');
    const { error } = parsed.type === 'session'
      ? await auth.setSession({ access_token: parsed.accessToken, refresh_token: parsed.refreshToken })
      : await auth.exchangeCodeForSession(parsed.code);
    if (error) throw error;
  } catch {
    navigate('/?error_code=session_failed');
    return true;
  }
  // Recovery (explicit type, or a reset requested on this device whose
  // PKCE code carries no type) must land on the set-new-password form:
  // App.jsx turns /?reset=1 into the AccountProfile recovery mode.
  const recovery = parsed.recovery
    || consumePasswordRecoveryPending(deps.storage ?? defaultStorage(), deps.now ?? Date.now());
  if (parsed.recovery) clearPasswordRecoveryPending(deps.storage ?? defaultStorage());
  navigate(recovery ? '/?reset=1' : '/studio');
  return true;
}

// Native Google sign-in: get the OAuth URL without navigating the WebView,
// then open it in a Custom Tab. Supabase redirects to NATIVE_AUTH_REDIRECT,
// which reopens the app and is handled by registerNativeAuthDeepLinks().
export async function startNativeGoogleSignIn(auth) {
  // A Google code is never a password recovery, even if a reset was
  // requested earlier on this device.
  clearPasswordRecoveryPending();
  const result = await auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: NATIVE_AUTH_REDIRECT,
      skipBrowserRedirect: true,
      // Let people pick/switch the Google account instead of silently
      // reusing whichever account the Custom Tab last signed in with.
      queryParams: { prompt: 'select_account' },
    },
  });
  if (result.error) return result;
  const url = result.data?.url;
  if (!url) return { error: new Error('Google sign-in is unavailable right now. Try again.') };
  await Browser.open({ url });
  return { message: 'Finish signing in with Google, then you will come back to Duet.' };
}

let registered = false;
let lastHandledUrl = '';

// Register the deep-link listener. Call once, native platforms only.
export function registerNativeAuthDeepLinks() {
  if (registered) return;
  registered = true;
  const handle = (url) => {
    if (!url || url === lastHandledUrl) return;
    lastHandledUrl = url;
    handleAuthCallback(url).catch(() => {});
  };
  App.addListener('appUrlOpen', ({ url }) => handle(url)).catch(() => {});
  // Cold start: the app may have been launched by the deep link itself.
  App.getLaunchUrl().then((launch) => handle(launch?.url)).catch(() => {});
}
