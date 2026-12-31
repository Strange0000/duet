import { App } from '@capacitor/app';
import { loadNotificationPrefs } from './androidNotifications';

const APP_LINK_HOST = 'duet-music-app.pages.dev';
const UPDATE_MANIFEST_URL = `https://${APP_LINK_HOST}/downloads/manifest.json`;

function getBridge() {
  return typeof window !== 'undefined' ? window.DuetNative ?? null : null;
}

/**
 * Long-press app-icon shortcuts (res/xml/shortcuts.xml) open
 * in.sumitjaiswal.duet://shortcut/<action>. Map each action to its
 * in-app route; anything else is not a shortcut.
 */
export const SHORTCUT_ROUTES = {
  create: '/studio/create',
  join: '/studio/join',
  karaoke: '/studio/karaoke',
};

export function parseShortcutDeepLink(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'in.sumitjaiswal.duet:' || url.hostname !== 'shortcut') return null;
  const action = url.pathname.replace(/^\/+|\/+$/g, '');
  return Object.hasOwn(SHORTCUT_ROUTES, action) ? SHORTCUT_ROUTES[action] : null;
}

/**
 * Parse an Android App Link (https://duet-music-app.pages.dev/room/<CODE> or
 * /party/<ID>) into an in-app relative path. Returns null for unrelated URLs.
 * App-icon shortcut URLs (in.sumitjaiswal.duet://shortcut/…) parse too, so
 * Capacitor's launch-URL / appUrlOpen handling routes them like invites.
 */
export function parseAppDeepLink(rawUrl) {
  const shortcut = parseShortcutDeepLink(rawUrl);
  if (shortcut) return shortcut;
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

export function syncNativeMediaNotification({ title, artist, isPlaying = false, hasMic = false, canControl = false, canStep = false, hasVideo = false, artwork = '', roomCode = '', hostName = '', positionMs = 0, durationMs = 0 } = {}) {
  const bridge = getBridge();
  if (!bridge) return;
  try {
    if (!title && !isPlaying && !hasMic) {
      bridge.stopMediaSession?.();
    } else if (bridge.startMediaSessionRich) {
      bridge.startMediaSessionRich(JSON.stringify({
        title: title || 'Duet', artist: artist || 'Listening together',
        isPlaying: Boolean(isPlaying), hasMic: Boolean(hasMic),
        canControl: Boolean(canControl), canStep: Boolean(canStep), hasVideo: Boolean(hasVideo),
        artwork: artwork || '', roomCode: roomCode || '', hostName: hostName || '',
        positionMs: Math.max(0, Math.round(positionMs || 0)),
        durationMs: Math.max(0, Math.round(durationMs || 0)),
      }));
    } else {
      bridge.startMediaSession?.(title || 'Duet', artist || 'Listening together', Boolean(isPlaying), Boolean(hasMic), Boolean(canControl), Boolean(canStep), Boolean(hasVideo));
    }
  } catch { /* Ignore on unsupported platforms. */ }
}

let notificationPermissionAsked = false;
/** Ask for notification permission at first room play, not on app launch. */
export function requestNotificationPermissionOnce() {
  if (notificationPermissionAsked) return;
  notificationPermissionAsked = true;
  try { getBridge()?.requestNotificationPermission?.(); } catch { /* ignore */ }
}

const PENDING_ROOM_ACTION_KEY = 'duet-pending-room-action';

/**
 * Handle one queued lock-screen/bar action. Room actions run in RoomView
 * (live socket); DM reply / follow-back / mark-read run in studioActivity
 * (has the account token). Anything that needs a room we are not in is
 * stored and the room is opened — never faked as sent.
 */
export function handleNotificationAction(action, win = globalThis.window) {
  if (!action?.id || !win) return 'ignored';
  const data = action.data ?? {};
  const safeRoomCode = typeof data.roomCode === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(data.roomCode)
    ? data.roomCode
    : '';
  const safeRoute = typeof data.route === 'string' && /^\/(?!\/)/.test(data.route) ? data.route : '';
  const roomActions = ['reply-room-chat', 'join-approve', 'join-decline', 'karaoke-sing', 'karaoke-pass'];
  if (roomActions.includes(action.id)) {
    const inRoom = Boolean(safeRoomCode) && win.location.pathname === `/room/${safeRoomCode}`;
    if (inRoom) {
      win.dispatchEvent(new CustomEvent('duet:notification-room-action', { detail: action }));
      return 'room';
    }
    try { win.localStorage?.setItem(PENDING_ROOM_ACTION_KEY, JSON.stringify(action)); } catch { /* ignore */ }
    if (safeRoomCode) win.location.assign(`/room/${encodeURIComponent(safeRoomCode)}`);
    return 'queued-room';
  }
  if (['reply-dm', 'follow-back'].includes(action.id) || data.markRead) {
    win.dispatchEvent(new CustomEvent('duet:notification-account-action', { detail: action }));
  }
  if (action.id === 'open' && safeRoute
      && `${win.location.pathname}${win.location.search}` !== safeRoute) {
    win.location.assign(safeRoute);
    return 'open';
  }
  return 'account';
}

export function drainNotificationActions() {
  try {
    const raw = getBridge()?.drainPendingNotificationActions?.();
    const actions = raw ? JSON.parse(raw) : [];
    for (const action of Array.isArray(actions) ? actions : []) handleNotificationAction(action);
    return actions;
  } catch {
    return [];
  }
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

export function canShareImageNatively() {
  return Boolean(getBridge()?.shareImageDataUrl);
}

export function shareImageWithNativeSheet({ dataUrl, filename = 'duet-invite-qr.png', title = 'Duet room QR', text = '' } = {}) {
  const bridge = getBridge();
  if (!bridge?.shareImageDataUrl || !dataUrl) return false;
  try {
    return Boolean(bridge.shareImageDataUrl(dataUrl, filename, title, text));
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

/**
 * R5 (1.0.34): PiP window is 16:9; a portrait/tall source rect made
 * Android shrink it to a tiny/black box. Center-crop the measured rect
 * to 16:9 before handing it to native (pre-class aspect).
 */
export function pipAspectRect(rect) {
  if (!rect) return null;
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  if (width < 40 || height < 40) return null;
  const target = 16 / 9;
  if (Math.abs(width / height - target) < 0.02) return rect;
  if (width / height > target) {
    const w = Math.round(height * target);
    const left = rect.left + Math.round((width - w) / 2);
    return { ...rect, left, right: left + w };
  }
  const h = Math.round(width / target);
  const top = rect.top + Math.round((height - h) / 2);
  return { ...rect, top, bottom: top + h };
}

/** Measure the stage (video/artwork, else mini-player art) and send its rect to native PiP. */
export function syncNativePipSourceRect(doc = globalThis.document, win = globalThis.window) {
  // Lazily arm scroll/rotate re-measurement on first real use too, in
  // case this runs before registerNativePlatform().
  if (win && win === globalThis.window) registerPipSourceRectListeners(win);
  try {
    // Bug 22: try each candidate IN ORDER and take the first usable
    // rect. One combined querySelector returns the first match in DOM
    // order, so on non-Listen tabs the hidden/tiny stage video won and
    // the mini-player fallback was never tried (rect sent as 0s).
    let out = null;
    for (const selector of ['.room-video', '.room-artwork', '.room-android-mini img', '.room-android-mini']) {
      const el = doc?.querySelector?.(selector);
      out = pipSourceRect(el?.getBoundingClientRect?.(), win?.devicePixelRatio || 1,
        win ? { width: win.innerWidth, height: win.innerHeight } : null);
      if (out) { out = pipAspectRect(out); break; }
    }
    getBridge()?.setPipSourceRect?.(out?.left ?? 0, out?.top ?? 0, out?.right ?? 0, out?.bottom ?? 0);
    return out;
  } catch { return null; }
}

let pipRectListenersRegistered = false;

/**
 * Bug 22: the rect went stale on scroll/rotate — it was only measured
 * when RoomView's effect ran (track/tab change). Re-measure (coalesced
 * to one animation frame) on scroll/resize/orientationchange so the
 * native side always holds a fresh source rect for auto-PiP on Home.
 */
export function registerPipSourceRectListeners(win = globalThis.window) {
  if (pipRectListenersRegistered || !win?.addEventListener) return false;
  pipRectListenersRegistered = true;
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    const run = () => { scheduled = false; syncNativePipSourceRect(); };
    if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(run);
    else run();
  };
  win.addEventListener('scroll', schedule, { capture: true, passive: true });
  win.addEventListener('resize', schedule);
  win.addEventListener('orientationchange', schedule);
  return true;
}

export function enterNativePip() {
  try {
    // Bug 22: recompute fresh at PiP enter, never the stale rect.
    syncNativePipSourceRect();
    getBridge()?.enterPip?.();
  } catch { /* Ignore on non-native platforms. */ }
}

const DEFAULT_APK_URL = `https://${APP_LINK_HOST}/downloads/Duet.apk`;

/** Only ever hand the user a Duet-hosted APK link, whatever the
 *  manifest says: https on the app host, or a same-site /downloads/
 *  path resolved against it. Anything else falls back to the default. */
export function safeApkDownloadUrl(rawUrl) {
  if (typeof rawUrl === 'string' && rawUrl) {
    try {
      const url = new URL(rawUrl, `https://${APP_LINK_HOST}`);
      if (url.protocol === 'https:' && url.hostname === APP_LINK_HOST
          && url.pathname.startsWith('/downloads/')) {
        return url.href;
      }
    } catch { /* fall through to default */ }
  }
  return DEFAULT_APK_URL;
}

/**
 * Check public/downloads/manifest.json for the latest Android APK and
 * report an honest state for the Settings UI (improvements A):
 *  - 'update-available'  latest > current (downloadUrl set)
 *  - 'up-to-date'        latest <= current
 *  - 'latest-known'      no current version to compare (web build):
 *                        latest + downloadUrl still shown, no claim
 *  - 'unavailable'       manifest reachable but no Android APK/version
 *                        published in it yet
 *  - 'offline'           manifest could not be fetched at all
 * Never auto-installs anything: the UI only opens downloadUrl when
 * the user taps Download, and Android shows its own install prompt.
 */
export async function checkAndroidUpdateStatus({
  fetchImpl = globalThis.fetch,
  currentVersion,
  manifestUrl = UPDATE_MANIFEST_URL,
} = {}) {
  const version = currentVersion ?? getNativeAppInfo()?.versionName ?? null;
  const base = { currentVersion: version, latestVersion: null, downloadUrl: null };
  if (typeof fetchImpl !== 'function') return { ...base, state: 'offline' };
  let data;
  try {
    const res = await fetchImpl(manifestUrl, { cache: 'no-store' });
    if (!res.ok) return { ...base, state: 'unavailable' };
    data = await res.json();
  } catch {
    return { ...base, state: 'offline' };
  }
  const latest = typeof data?.androidVersion === 'string' && data.androidVersion
    ? data.androidVersion.replace(/^v/i, '')
    : null;
  if (!data?.android || !latest) return { ...base, state: 'unavailable' };
  const downloadUrl = safeApkDownloadUrl(data.androidUrl);
  if (!version) return { ...base, state: 'latest-known', latestVersion: latest, downloadUrl };
  return {
    ...base,
    state: compareVersions(latest, version) > 0 ? 'update-available' : 'up-to-date',
    latestVersion: latest,
    downloadUrl,
  };
}

/**
 * Back-compat wrapper for the launch check + banner: the update
 * object only when a newer APK exists, otherwise null.
 */
export async function checkAndroidUpdate(options = {}) {
  const status = await checkAndroidUpdateStatus(options);
  if (status.state !== 'update-available') return null;
  return {
    currentVersion: status.currentVersion,
    latestVersion: status.latestVersion,
    downloadUrl: status.downloadUrl,
  };
}

let lastRootBackAt = null;

export function resetNativeBackExitTimer() {
  lastRootBackAt = null;
}

/**
 * Handle Android hardware Back button cleanly:
 * 1) Close open modal dialog / sheet / Escape-dismissible overlay
 * 2) Inside the Android room, return from Queue/Lyrics/Chat/Add/Lobby to Listen
 * 3) Navigate back in browser history if possible
 * 4) Require a second Back tap within 2s before exiting at the root screen
 */
export function handleNativeBackButton({ canGoBack = false } = {}, deps = {}) {
  const doc = deps.document ?? globalThis.document;
  const win = deps.window ?? globalThis.window;
  const now = deps.now ?? Date.now;
  const exitApp = deps.exitApp ?? (() => App.exitApp());

  const openDialog = doc?.querySelector?.('dialog[open]');
  if (openDialog && typeof openDialog.close === 'function') {
    openDialog.close();
    return 'closed-dialog';
  }

  const openIgSheet = doc?.querySelector?.('.ig-sheet-backdrop');
  if (openIgSheet && typeof openIgSheet.click === 'function') {
    openIgSheet.click();
    return 'closed-sheet';
  }

  // 1.0.34 phone-back: any open sheet/modal/lightbox closes first.
  // In-app back buttons are removed on Android, so this is the only
  // way back — it must cover every overlay, not just named ones.
  const openOverlay = doc?.querySelector?.(
    '.chat-media-lightbox, .duet-post-viewer, .backdrop-picker .room-theme-options:not([hidden]), [role="dialog"][aria-modal="true"]',
  );
  if (openOverlay) {
    const closer = openOverlay.querySelector?.(
      'button[aria-label^="Close" i], button[aria-label^="Back" i], .chat-media-lightbox-close',
    );
    if (closer && typeof closer.click === 'function') {
      closer.click();
      return 'closed-sheet';
    }
    if (typeof openOverlay.click === 'function' && openOverlay.classList?.contains?.('chat-media-lightbox')) {
      openOverlay.click();
      return 'closed-sheet';
    }
  }

  // Batch B: fullscreen is the topmost layer (header/settings/voice
  // are hidden under it), so Back exits it before closing panels the
  // user cannot see.
  const openFullscreen = doc?.querySelector?.('.room-video[data-android-fullscreen="true"] .room-video-fullscreen');
  if (openFullscreen && typeof openFullscreen.click === 'function') {
    openFullscreen.click();
    return 'closed-fullscreen';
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

  const openVoice = doc?.querySelector?.('.room-voice-popover:not([hidden])');
  if (openVoice) {
    const voiceClose = doc?.querySelector?.('.room-voice-popover .room-panel-close, .room-voice-trigger[aria-expanded="true"]');
    if (voiceClose && typeof voiceClose.click === 'function') {
      voiceClose.click();
      return 'closed-voice';
    }
  }

  const openRoomNotifications = doc?.querySelector?.('.room-notifications');
  if (openRoomNotifications) {
    const notifClose = openRoomNotifications.querySelector?.('.room-panel-close, button[aria-label*="Close" i]');
    if (notifClose && typeof notifClose.click === 'function') {
      notifClose.click();
      return 'closed-notifications';
    }
  }

  const openSidebar = doc?.querySelector?.('.studio-application[data-sidebar-open="true"] .studio-app-menu');
  if (openSidebar && typeof openSidebar.click === 'function') {
    openSidebar.click();
    return 'closed-sidebar';
  }

  const androidRoom = doc?.querySelector?.('.duet-android-room[data-android-tab]');
  const activeTab = androidRoom?.getAttribute?.('data-android-tab');
  if (androidRoom && activeTab && activeTab !== 'player') {
    const listenBtn = androidRoom.querySelector?.('.room-mobile-nav button');
    if (listenBtn && typeof listenBtn.click === 'function') {
      listenBtn.click();
      return 'room-listen-tab';
    }
  }

  // Room Listen tab: Back asks before leaving (RoomView shows the
  // session summary / leave confirm), never exits silently.
  if (androidRoom && activeTab === 'player') {
    win?.dispatchEvent?.(new CustomEvent('duet:room-exit-confirm'));
    return 'room-exit-confirm';
  }

  const pathname = win?.location?.pathname || '';
  const search = win?.location?.search || '';
  const topLevel = ['/', '/studio', '/live', '/messages', '/profile'].includes(pathname)
    && !/[?&](to|tab)=/.test(search);
  if (!topLevel && (canGoBack || (win?.history?.length ?? 0) > 1)) {
    win?.history?.back?.();
    return 'history-back';
  }
  if (!topLevel && pathname) {
    // History stack exhausted (deep link / replaceState entry): go to
    // the parent screen instead of exiting the app from a subpage.
    const parent = /[?&]to=/.test(search) && pathname === '/messages' ? '/messages'
      : /[?&]tab=/.test(search) && pathname === '/profile' ? '/profile'
      : pathname.startsWith('/settings/') ? '/settings'
      : pathname.startsWith('/studio/') ? '/studio'
      : pathname.startsWith('/community/') ? '/community'
      : pathname.startsWith('/profile/') ? '/profile'
      : pathname.startsWith('/room/') || pathname.startsWith('/party/') ? '/studio'
      : '/studio';
    if (typeof win?.location?.assign === 'function') win.location.assign(parent);
    return 'parent-route';
  }

  const ts = now();
  if (lastRootBackAt === null || ts - lastRootBackAt > 2000) {
    lastRootBackAt = ts;
    win?.dispatchEvent?.(new CustomEvent('duet:native-exit-hint'));
    return 'exit-confirm';
  }
  lastRootBackAt = null;
  exitApp();
  return 'exit';
}

export const UPDATE_NOTIFIED_KEY = 'duet-update-notified-version';
let updatePermissionRequested = false;

/**
 * Post the one-per-version update notification, marking the version
 * notified ONLY when it can actually show. Marking first (the old code)
 * permanently suppressed the alert when notification permission had
 * not been granted yet, or the master "All notifications" switch was
 * off: the native side dropped it, but the JS key already said done.
 * Returns true when the notification was handed to native.
 */
export function notifyAndroidUpdate(update, deps = {}) {
  if (!update?.latestVersion || !update?.downloadUrl) return false;
  const storage = deps.storage ?? (() => { try { return globalThis.localStorage; } catch { return null; } })();
  let notified = '';
  try { notified = storage?.getItem(UPDATE_NOTIFIED_KEY) || ''; } catch { /* ignore */ }
  if (notified === update.latestVersion) return false;
  // Master switch off: no update notification, and do not mark — turning
  // it back on should still alert for this version.
  const prefs = deps.prefs ?? loadNotificationPrefs(storage ?? undefined);
  if (prefs?.all === false) return false;
  const bridge = deps.bridge ?? getBridge();
  if (!bridge?.showUpdateNotification) return false;
  let permission = 'unknown';
  try { permission = bridge.notificationPermissionState?.() || 'unknown'; } catch { /* unknown */ }
  if (permission !== 'granted') {
    // Ask, but stay unmarked: MainActivity re-runs the update check
    // when permission is granted, and the next foreground check here
    // retries too.
    if (permission === 'denied' && !updatePermissionRequested) {
      // Once per session: re-asking on every foreground check would
      // loop the system dialog right after the user denies it.
      updatePermissionRequested = true;
      try { bridge.requestNotificationPermission?.(); } catch { /* ignore */ }
    }
    return false;
  }
  try {
    bridge.showUpdateNotification(update.latestVersion, update.downloadUrl);
  } catch {
    return false; // banner still shows; retry on a later check
  }
  try { storage?.setItem(UPDATE_NOTIFIED_KEY, update.latestVersion); } catch { /* ignore */ }
  return true;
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
  // Long-press app-icon shortcuts while Duet is already running:
  // MainActivity.onNewIntent forwards the action as this event
  // (cold starts arrive via getLaunchUrl above instead).
  if (typeof window !== 'undefined') {
    window.addEventListener('duet:native-shortcut', (event) => {
      const route = SHORTCUT_ROUTES[event?.detail?.action];
      if (route && window.location.pathname !== route) window.location.assign(route);
    });
  }

  // 4. Sync Android status & navigation bar icons when Light/Dark mode toggles
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    const applyAppearance = () => {
      const activeRoom = document.querySelector('.studio-room:not([data-docked="true"])[data-appearance]');
      const studioApp = document.querySelector('.studio-application[data-theme]');
      const mode = activeRoom?.getAttribute('data-appearance')
        || studioApp?.getAttribute('data-theme')
        || document.documentElement.getAttribute('data-theme')
        || 'dark';
      syncSystemBarAppearance(mode === 'light');
    };
    applyAppearance();
    const observer = new MutationObserver(applyAppearance);
    observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-appearance', 'data-theme', 'data-docked'],
    });
  }

  // 5. Notification actions from lock screen / bar (queued natively so
  // they survive the app being killed). Permission is asked at first
  // room play (RoomView), not on launch.
  if (typeof window !== 'undefined') {
    window.addEventListener('duet:native-notification', () => drainNotificationActions());
    drainNotificationActions();
  }

  // 6. APK update check: on open, when app returns to foreground,
  // and every 6 hours while open. New version -> in-app banner plus
  // ONE Android notification-bar alert per version; tapping it opens
  // the APK download/install prompt (nothing installs silently).
  let lastUpdateCheckAt = 0;
  const runUpdateCheck = () => {
    const now = Date.now();
    if (now - lastUpdateCheckAt < 60_000) return;
    lastUpdateCheckAt = now;
    checkAndroidUpdate().then((update) => {
      if (!update || typeof window === 'undefined') return;
      window.dispatchEvent(new CustomEvent('duet:android-update', { detail: update }));
      // Only marks the version notified when permission is granted and
      // the master notifications switch is on (see notifyAndroidUpdate).
      if (!notifyAndroidUpdate(update)) lastUpdateCheckAt = 0;
    }).catch(() => {});
  };
  runUpdateCheck();
  if (typeof window !== 'undefined') {
    window.setInterval(runUpdateCheck, 6 * 60 * 60 * 1000);
    document.addEventListener?.('visibilitychange', () => {
      if (!document.hidden) runUpdateCheck();
    });
    window.addEventListener('focus', runUpdateCheck);
    App.addListener('appStateChange', ({ isActive }) => { if (isActive) runUpdateCheck(); }).catch(() => {});
  }

  // 7. Toggle compact full-bleed stage CSS during native Android PiP mode,
  // and keep the PiP source rect fresh on scroll/rotate (bug 22).
  registerPipSourceRectListeners();
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.addEventListener('duet:native-pip-change', (event) => {
      const active = Boolean(event?.detail?.active);
      document.documentElement.dataset.androidPip = active ? 'true' : 'false';
    });
  }
}
