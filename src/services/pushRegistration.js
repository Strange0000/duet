// FCM push registration (Android 1.0.5).
//
// The native side owns the Firebase Installation ID (FID — Google
// deprecated classic FCM tokens); JS registers it with the Duet backend
// while signed in so message/follow/like/comment/event/join pushes can
// reach the phone even when Duet is fully killed. Guests never register
// (those events need an account) and every failure is silent: no error
// UI, no fake "notifications on" state. Until google-services.json is in
// the APK the bridge returns "" and nothing is sent anywhere.
import { API_URL } from './apiClient';
import { isAndroidApp } from '../utils/androidApp';
import { loadNotificationPrefs } from './androidNotifications';

function bridge() {
  return typeof window !== 'undefined' ? window.DuetNative ?? null : null;
}

/** Mirror the JS notification toggles into native prefs for killed-app FCM. */
export function syncNotificationPrefsToNative(prefs = loadNotificationPrefs()) {
  try {
    bridge()?.setNotificationPrefs?.(JSON.stringify(prefs));
  } catch { /* bridge unavailable (web/desktop) */ }
}

async function pushRequest(method, accessToken, pushToken, { fetchImpl = globalThis.fetch, apiUrl = API_URL } = {}) {
  if (!accessToken || !pushToken || typeof fetchImpl !== 'function') return false;
  try {
    const response = await fetchImpl(`${apiUrl}/api/push/register`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ token: pushToken, platform: 'android' }),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function registerPushDevice(accessToken, pushToken, deps) {
  return pushRequest('POST', accessToken, pushToken, deps);
}

export function unregisterPushDevice(accessToken, pushToken, deps) {
  const token = pushToken ?? readNativePushToken();
  return pushRequest('DELETE', accessToken, token, deps);
}

export function readNativePushToken() {
  try {
    return bridge()?.getPushToken?.() || '';
  } catch {
    return '';
  }
}

/**
 * Stateful registration controller (one per app session owner).
 * update(accessToken, userId) on every session change; handleNativeToken
 * when FCM (re)registers the install. Repeat registrations for the same
 * account+device are deduped; failures clear the dedupe so the next
 * focus/session change retries (e.g. profile created after sign-in).
 */
export function createPushRegistration({
  android = isAndroidApp(),
  fetchImpl = globalThis.fetch,
  apiUrl = API_URL,
  readToken = readNativePushToken,
  syncPrefs = syncNotificationPrefsToNative,
} = {}) {
  let current = null; // { accessToken, userId }
  let lastPushToken = '';
  let registeredKey = '';
  let inFlightKey = '';
  let inFlightPromise = null;

  async function attemptRegister() {
    if (!android || !current?.accessToken) return false;
    const pushToken = lastPushToken || readToken();
    if (!pushToken) return false;
    lastPushToken = pushToken;
    const key = `${current.userId ?? ''}:${pushToken}`;
    if (key === registeredKey) return true;
    if (key === inFlightKey && inFlightPromise) return inFlightPromise;
    inFlightKey = key;
    const run = registerPushDevice(current.accessToken, pushToken, { fetchImpl, apiUrl })
      .then((ok) => {
        if (ok && inFlightKey === key) registeredKey = key;
        return ok;
      })
      .finally(() => {
        if (inFlightKey === key) {
          inFlightKey = '';
          inFlightPromise = null;
        }
      });
    inFlightPromise = run;
    return run;
  }

  return {
    async update(accessToken, userId) {
      if (!android) return false;
      syncPrefs();
      if (accessToken) {
        current = { accessToken, userId };
        return attemptRegister();
      }
      // Signed out (or guest): unregister the previous account's device so
      // its pushes stop arriving on this phone. Best-effort — the explicit
      // logout path unregisters first while the session is still valid.
      const previous = current;
      current = null;
      registeredKey = '';
      if (previous?.accessToken && lastPushToken) {
        return unregisterPushDevice(previous.accessToken, lastPushToken, { fetchImpl, apiUrl });
      }
      return false;
    },
    async handleNativeToken(pushToken) {
      if (!android || !pushToken) return false;
      lastPushToken = pushToken;
      return attemptRegister();
    },
    /** Retry after a failed attempt (focus, prefs change, profile saved). */
    async retry() {
      return attemptRegister();
    },
  };
}
