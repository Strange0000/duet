import { App } from '@capacitor/app';

const APP_LINK_HOST = 'duet-music-app.pages.dev';
const UPDATE_MANIFEST_URL = `https://${APP_LINK_HOST}/downloads/manifest.json`;

function getBridge() {
  return typeof window !== 'undefined' ? window.DuetNative ?? null : null;
}

/**
 * Parse an Android App Link (https://duet-music-app.pages.dev/room/<CODE> or
 * /party/<ID>) into an in-app relative path. Returns null for unrelated URLs.
 */
export function parseAppDeepLink(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== APP_LINK_HOST) return null;
  if (/^\/room\/[A-Za-z0-9]{4,12}\/?$/.test(url.pathname) || /^\/party\/[A-Za-z0-9_-]{1,90}\/?$/.test(url.pathname)) {
    return `${url.pathname}${url.search}${url.hash}`;
  }
  return null;
}

/**
 * Compare two dot-separated semver strings (e.g. "0.4.1" vs "0.4.0").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareVersions(a, b) {
  const pa = String(a ?? '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b ?? '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function getNativeAppInfo() {
  const bridge = getBridge();
  if (!bridge?.getAppInfo) return null;
  try {
    return JSON.parse(bridge.getAppInfo());
  } catch {
    return null;
  }
}

export function syncSystemBarAppearance(isLight) {
  try {
    getBridge()?.setSystemBarAppearance?.(Boolean(isLight));
  } catch { /* Non-native or bridge unavailable. */ }
}

export function syncNativeMediaNotification({ title, artist, isPlaying = false, hasMic = false, canControl = false, canStep = false, hasVideo = false } = {}) {
  const bridge = getBridge();
  if (!bridge) return;
  try {
    if (!title && !isPlaying && !hasMic) {
      bridge.stopMediaSession?.();
    } else {
      bridge.startMediaSession?.(title || 'Duet', artist || 'Listening together', Boolean(isPlaying), Boolean(hasMic), Boolean(canControl), Boolean(canStep), Boolean(hasVideo));
    }
  } catch { /* Ignore on unsupported platforms. */ }
}

export function triggerNativeHaptic() {
  try {
    getBridge()?.hapticTap?.();
  } catch { /* Ignore. */ }
}

export function shareWithNativeSheet({ title, text, url } = {}) {
  const bridge = getBridge();
  if (!bridge?.shareText) return false;
  try {
    bridge.shareText(title || 'Duet', text || '', url || '');
    return true;
  } catch {
    return false;
  }
}

export function requestNativeAudioPermissions() {
  try {
    getBridge()?.requestNotificationAndBluetoothPermissions?.();
  } catch { /* Ignore. */ }
}

export function isNativePipSupported() {
  try {
    return Boolean(getBridge()?.isPipSupported?.());
  } catch {
    return false;
  }
}

/** Clamp a CSS-pixel rect to device px for PiP sourceRectHint; null if tiny/off-screen. */
export function pipSourceRect(rect, dpr = 1, viewport = null) {
  if (!rect) return null;
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  let { left, top, right, bottom } = rect;
  if (![left, top, right, bottom].every(Number.isFinite)) return null;
  if (viewport) {
    left = Math.max(0, left); top = Math.max(0, top);
    right = Math.min(viewport.width, right); bottom = Math.min(viewport.height, bottom);
  }
  if (right - left < 40 || bottom - top < 40) return null;
  return {
    left: Math.round(left * scale), top: Math.round(top * scale),
    right: Math.round(right * scale), bottom: Math.round(bottom * scale),
  };
}

/** Measure the stage (video/artwork, else mini-player art) and send its rect to native PiP. */
export function syncNativePipSourceRect(doc = globalThis.document, win = globalThis.window) {
  try {
    const el = doc?.querySelector?.('.room-video, .room-artwork, .room-android-mini img');
    const rect = el?.getBoundingClientRect?.();
    const out = pipSourceRect(rect, win?.devicePixelRatio || 1,
      win ? { width: win.innerWidth, height: win.innerHeight } : null);
    getBridge()?.setPipSourceRect?.(out?.left ?? 0, out?.top ?? 0, out?.right ?? 0, out?.bottom ?? 0);
    return out;
  } catch { return null; }
}

export function enterNativePip() {
  try {
    getBridge()?.enterPip?.();
  } catch { /* Ignore on non-native platforms. */ }
}

/**
 * Check public/downloads/manifest.json for a newer Android APK release.
 */
export async function checkAndroidUpdate({ fetchImpl = globalThis.fetch, currentVersion } = {}) {
  if (typeof fetchImpl !== 'function') return null;
  const version = currentVersion ?? getNativeAppInfo()?.versionName;
  if (!version) return null;
  try {
    const res = await fetchImpl(UPDATE_MANIFEST_URL, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    const latest = data?.androidVersion;
    if (!data?.android || !latest) return null;
    if (compareVersions(latest, version) > 0) {
      return {
        currentVersion: version,
        latestVersion: latest,
        downloadUrl: data.androidUrl || `https://${APP_LINK_HOST}/downloads`,
      };
    }
  } catch {
    // Offline or blocked; skip silently.
  }
  return null;
}

/**
 * Handle Android hardware Back button cleanly:
 * 1) Close open modal dialog / Escape-dismissible overlay (e.g. Karaoke, Settings)
 * 2) Navigate back in browser history if possible
 * 3) Otherwise exit/minimize the app
 */
export function handleNativeBackButton({ canGoBack = false } = {}, deps = {}) {
  const doc = deps.document ?? globalThis.document;
  const win = deps.window ?? globalThis.window;
  const exitApp = deps.exitApp ?? (() => App.exitApp());

  const openDialog = doc?.querySelector?.('dialog[open]');
  if (openDialog && typeof openDialog.close === 'function') {
    openDialog.close();
    return 'closed-dialog';
  }

  const openKaraoke = doc?.querySelector?.('.karaoke-stage');
  if (openKaraoke) {
    const EventCtor = win?.KeyboardEvent ?? globalThis.KeyboardEvent;
    const esc = EventCtor
      ? new EventCtor('keydown', { key: 'Escape', bubbles: true })
      : { type: 'keydown', key: 'Escape', bubbles: true };
    win?.dispatchEvent?.(esc);
    return 'closed-karaoke';
  }

  const closeSettings = doc?.querySelector?.('.room-settings .room-panel-close');
  if (closeSettings && typeof closeSettings.click === 'function') {
    closeSettings.click();
    return 'closed-settings';
  }

  if (canGoBack || (win?.history?.length ?? 0) > 1) {
    win?.history?.back?.();
    return 'history-back';
  }

  exitApp();
  return 'exit';
}

let platformRegistered = false;

/**
 * Register Android native lifecycle integrations (called once on native startup).
 */
export function registerNativePlatform() {
  if (platformRegistered) return;
  platformRegistered = true;

  // 1. Hardware back button
  App.addListener('backButton', ({ canGoBack }) => {
    handleNativeBackButton({ canGoBack });
  }).catch(() => {});

  // 2. App resume signal so Socket.IO / clock sync immediately recovers
  App.addListener('appStateChange', ({ isActive }) => {
    if (isActive && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('duet:app-resume'));
    }
  }).catch(() => {});

  // 3. Android App Links for /room/* and /party/* invites
  const handleAppLink = (url) => {
    const path = parseAppDeepLink(url);
    if (path && typeof window !== 'undefined' && `${window.location.pathname}${window.location.search}${window.location.hash}` !== path) {
      window.location.assign(path);
    }
  };
  App.addListener('appUrlOpen', ({ url }) => handleAppLink(url)).catch(() => {});
  App.getLaunchUrl().then((launch) => handleAppLink(launch?.url)).catch(() => {});

  // 4. Sync Android status & navigation bar icons when Light/Dark mode toggles
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    const applyAppearance = () => {
      const el = document.querySelector('.studio-room[data-appearance], [data-theme]');
      const mode = el?.getAttribute('data-appearance') || el?.getAttribute('data-theme') || 'dark';
      syncSystemBarAppearance(mode === 'light');
    };
    applyAppearance();
    const observer = new MutationObserver(applyAppearance);
    observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-appearance', 'data-theme'],
    });
  }

  // 5. Request runtime Bluetooth & notification permissions on first native launch
  requestNativeAudioPermissions();

  // 6. Non-blocking APK update check
  checkAndroidUpdate().then((update) => {
    if (update && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('duet:android-update', { detail: update }));
    }
  }).catch(() => {});

  // 7. Toggle compact full-bleed stage CSS during native Android PiP mode
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.addEventListener('duet:native-pip-change', (event) => {
      const active = Boolean(event?.detail?.active);
      document.documentElement.dataset.androidPip = active ? 'true' : 'false';
    });
  }
}
