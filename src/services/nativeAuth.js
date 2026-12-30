import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { accountClient } from './accountClient';

// Deep link Supabase redirects to after Google sign-in in the Android app.
// Must also be added in Supabase dashboard -> Authentication -> URL
// Configuration -> Redirect URLs, or Supabase falls back to the Site URL
// (the website) and the session never reaches the app.
export const NATIVE_AUTH_REDIRECT = 'in.sumitjaiswal.duet://auth-callback';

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
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  if (accessToken && refreshToken) {
    return { type: 'session', accessToken, refreshToken, recovery: hash.get('type') === 'recovery' };
  }
  const code = query.get('code');
  if (code) return { type: 'code', code };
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
  navigate(parsed.recovery ? '/?reset=1' : '/studio');
  return true;
}

// Native Google sign-in: get the OAuth URL without navigating the WebView,
// then open it in a Custom Tab. Supabase redirects to NATIVE_AUTH_REDIRECT,
// which reopens the app and is handled by registerNativeAuthDeepLinks().
export async function startNativeGoogleSignIn(auth) {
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
