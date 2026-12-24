// Desktop-only behaviour. The live website never activates this module's
// effects because VITE_DUET_DESKTOP is only set by the Tauri build scripts
// and the Tauri runtime globals only exist inside the desktop shell.
export const isDesktopApp = import.meta.env.VITE_DUET_DESKTOP === '1'
  || (typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__));

// Fallback only — the real version comes from Tauri (getVersion) so the
// settings panel / error log never drift from the installed build.
export let DESKTOP_VERSION = '0.3.7';
export const DESKTOP_AUTH_REDIRECT = 'duet://auth-callback';
export const publicOrigin = isDesktopApp || typeof window === 'undefined' ? 'https://duet-music-app.pages.dev' : window.location.origin;

let desktopVersionPromise = null;
export function getDesktopVersion() {
  if (!desktopVersionPromise) {
    desktopVersionPromise = (async () => {
      if (isDesktopApp) {
        try {
          const { getVersion } = await import('@tauri-apps/api/app');
          const version = await getVersion();
          if (version) DESKTOP_VERSION = version;
        } catch { /* keep fallback */ }
      }
      return DESKTOP_VERSION;
    })();
  }
  return desktopVersionPromise;
}

let notificationPermission; // undefined = unknown, true/false = last known answer

export function desktopNotificationsEnabled() {
  try { return localStorage.getItem('duet-desktop-notifications') !== 'off'; } catch { return true; }
}

let notificationClickReady = false;
async function installNotificationClick(plugin) {
  if (notificationClickReady || typeof plugin.onAction !== 'function') return;
  notificationClickReady = true;
  try {
    await plugin.onAction(async (notification) => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        await win.show(); await win.unminimize(); await win.setFocus();
        const route = notification?.extra?.route;
        if (typeof route === 'string' && route.startsWith('/') && route !== window.location.pathname) {
          spaNavigate(route);
        }
      } catch { /* browser preview */ }
    });
  } catch { /* older plugin */ }
}

// Rich Windows toast payload. Tauri plugin-notification Options support
// title/body/largeBody/summary/group/icon/extra; on Windows the toast
// shows title + body (largeBody expands in Notification Centre), the app
// icon, and `icon` when it resolves. Avatar URLs are passed as icon and
// we retry without it if the platform rejects a remote icon, so a bad
// avatar never loses the notification itself.
const NOTIFICATION_LABELS = {
  dm: 'Direct message', chat: 'Room chat', roomInvite: 'Room invite',
  invite: 'Room invite', follow: 'New follower', join: 'Joined your room',
  join_request: 'Join request', dedication: 'Song dedication',
  like: 'Post liked', comment: 'New comment', announcement: 'Announcement',
  update: 'Update available', test: 'Test',
};

export function buildNotificationPayload(title, body, opts = {}) {
  const type = typeof opts.type === 'string' && opts.type ? opts.type : 'duet';
  const label = opts.label || NOTIFICATION_LABELS[type] || 'Duet';
  const cleanTitle = String(title || 'Duet').slice(0, 120);
  const cleanBody = String(body || '').slice(0, 240);
  const detailLines = [label, opts.context, cleanBody].filter(Boolean);
  const payload = {
    title: cleanTitle,
    body: cleanBody || label,
    largeBody: detailLines.join('\n'),
    summary: label,
    group: `duet-${type}`,
    extra: { type, route: opts.route || null, roomCode: opts.roomCode || null },
  };
  const avatar = opts.avatar || opts.image || opts.icon;
  if (typeof avatar === 'string' && /^https:\/\//.test(avatar)) {
    payload.icon = avatar;
    payload.largeIcon = avatar;
  }
  return payload;
}

export async function notifyDesktop(title, body, opts = {}) {
  if (!isDesktopApp || !desktopNotificationsEnabled()) return false;
  try {
    const plugin = await import('@tauri-apps/plugin-notification');
    void installNotificationClick(plugin);
    // Recheck whenever the cached answer is not a definite "granted": the
    // user may have enabled notifications in Windows Settings since the
    // last (denied) check, and a stale `false` must not mute us forever.
    if (notificationPermission !== true) {
      notificationPermission = await plugin.isPermissionGranted();
      if (!notificationPermission) {
        notificationPermission = (await plugin.requestPermission()) === 'granted';
      }
    }
    if (!notificationPermission) return false;
    const payload = buildNotificationPayload(title, body, opts);
    try {
      plugin.sendNotification(payload);
    } catch {
      // Remote avatar icon rejected by platform: resend plain.
      const { icon, largeIcon, ...plain } = payload;
      plugin.sendNotification(plain);
    }
    return true;
  } catch {
    return false;
  }
}

function sparkle(x, y, burst = false) {
  const colours = ['#dcb2e8', '#d8709e', '#7ee2b8', '#f4c97a', '#ffffff', '#93c5fd'];
  const count = burst ? 10 : 1;
  for (let i = 0; i < count; i += 1) {
    const el = document.createElement('span');
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const distance = burst ? 30 + Math.random() * 34 : 0;
    el.className = burst && i % 3 === 0 ? 'duet-desktop-sparkle duet-desktop-star' : 'duet-desktop-sparkle';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty('--dx', `${Math.cos(angle) * distance}px`);
    el.style.setProperty('--dy', `${Math.sin(angle) * distance - (burst ? 28 : 24)}px`);
    el.style.setProperty('--spark', colours[i % colours.length]);
    document.body.appendChild(el);
    window.setTimeout(() => el.remove(), 800);
  }
}

async function currentWindow() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow();
}

// Duet starts maximized by default (tauri.conf.json + installWindowMemory).
// This flag is set only when the user explicitly unmaximizes (titlebar
// button, double-click drag area, OS unmaximize/drag), and cleared when
// they maximize again — it is the only saved state that overrides the
// maximized default on the next launch.
const UNMAXIMIZED_KEY = 'duet-window-unmaximized';

function userExplicitlyUnmaximized() {
  try { return localStorage.getItem(UNMAXIMIZED_KEY) === '1'; } catch { return false; }
}

function recordExplicitUnmaximized(unmaximized) {
  try {
    if (unmaximized) localStorage.setItem(UNMAXIMIZED_KEY, '1');
    else localStorage.removeItem(UNMAXIMIZED_KEY);
  } catch { /* storage unavailable */ }
}

// SPA navigation for titlebar actions. A full location.assign() reload
// tears down the live room (socket, player, dock); pushing the route with
// the duetDock history state keeps the room mounted underneath, exactly
// like the in-app Studio links (see services/studioNavigation.js), and the
// synthetic popstate makes the router re-render at the new pathname.
function currentRoomCode() {
  const match = /^\/room\/([^/]+)/.exec(window.location.pathname);
  if (match) {
    try { return decodeURIComponent(match[1]); } catch { return match[1]; }
  }
  const dock = window.history.state?.duetDock;
  return typeof dock === 'string' && dock ? dock : null;
}

function spaNavigate(path) {
  const roomCode = currentRoomCode();
  window.history.pushState(roomCode ? { duetDock: roomCode } : null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

// Other parts of the app (activity/message alerts) ask for a desktop
// notification by dispatching `duet-notify` with { title, body } instead
// of importing this module; route those through notifyDesktop so the
// permission check and the user's notifications on/off setting apply.
function installNotifyListener() {
  if (window.__duetNotifyListener) return;
  window.__duetNotifyListener = true;
  window.addEventListener('duet-notify', (event) => {
    const detail = event?.detail || {};
    const title = typeof detail.title === 'string' && detail.title ? detail.title : 'Duet';
    const body = typeof detail === 'string' ? detail
      : (typeof detail.body === 'string' ? detail.body
        : (typeof detail.message === 'string' ? detail.message : ''));
    void notifyDesktop(title, body, detail && typeof detail === 'object' ? detail : {});
  });
}

function installTitlebar() {
  if (document.querySelector('.duet-titlebar')) return;
  const bar = document.createElement('div');
  bar.className = 'duet-titlebar';
  // NOTE: no data-tauri-drag-region. Tauri's injected drag-region handling
  // swallows mousedown on/inside the region, which made the brand button
  // (and, when the region overlapped, the window controls) unreliable.
  // Dragging is started manually below, only from the empty drag area.
  bar.innerHTML = `
    <div class="duet-titlebar-drag">
      <button type="button" class="duet-titlebar-brand" data-action="home" aria-label="Duet home">
        <span class="duet-titlebar-logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        <strong>Duet</strong><span class="duet-titlebar-tag">One song. Same second.</span>
      </button>
    </div>
    <div class="duet-titlebar-controls">
      <button type="button" class="duet-titlebar-icon" data-action="theme" aria-label="Toggle light/dark theme" title="Light / dark theme"><span class="duet-titlebar-theme-icon" aria-hidden="true">☀</span></button>
      <button type="button" class="duet-titlebar-icon" data-action="notifications" aria-label="Notifications" title="Notifications"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><span class="duet-titlebar-badge" hidden></span></button>
      <button type="button" class="duet-titlebar-icon" data-action="settings" aria-label="Desktop settings" title="Desktop settings">⚙</button>
      <button type="button" data-action="minimize" aria-label="Minimize">−</button>
      <button type="button" data-action="maximize" aria-label="Maximize">▢</button>
      <button type="button" data-action="close" aria-label="Close to tray">×</button>
    </div>`;
  document.body.prepend(bar);

  const runWindowAction = async (action) => {
    // Brand goes to the Lobby (/studio), docked over the room when one is
    // live — never a reload, which would leave the room.
    if (action === 'home') { spaNavigate('/studio'); return; }
    if (action === 'settings') { openDesktopSettings(); return; }
    if (action === 'theme') {
      const existing = document.querySelector('button[aria-label^="Switch to "][aria-label$=" mode"]');
      if (existing) existing.click();
      else {
        try {
          const cur = localStorage.getItem('duet_landing_theme') || localStorage.getItem('duet_home_theme') || 'dark';
          const next = cur === 'light' ? 'dark' : 'light';
          localStorage.setItem('duet_landing_theme', next);
          localStorage.setItem('duet_home_theme', next);
        } catch { /* ignore */ }
        window.location.reload();
      }
      setTimeout(syncThemeIcon, 60);
      return;
    }
    if (action === 'notifications') {
      const bell = document.querySelector('.studio-notifications .studio-app-icon');
      if (bell) bell.click(); else spaNavigate('/notifications');
      return;
    }
    try {
      const win = await currentWindow();
      if (action === 'minimize') await win.minimize();
      if (action === 'maximize') {
        await win.toggleMaximize();
        // Remember an explicit unmaximize so the next launch respects it
        // instead of forcing the maximized default again.
        try { recordExplicitUnmaximized(!(await win.isMaximized())); } catch { /* ignore */ }
      }
      if (action === 'close') {
        // Hide to tray directly instead of close(): close() depends on the
        // Rust CloseRequested handler intercepting it, and if that event is
        // ever not delivered the button appears to do nothing. hide() is
        // exactly the intended end state (tray Quit really exits).
        try { await win.hide(); } catch { await win.close(); }
      }
    } catch { /* browser preview */ }
  };

  // Direct listeners per button (not delegation) and stop pointerdown from
  // bubbling into any drag handling, so controls always receive their click.
  bar.querySelectorAll('button[data-action]').forEach((button) => {
    button.addEventListener('pointerdown', (event) => event.stopPropagation());
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      void runWindowAction(button.dataset.action);
    });
  });

  const themeIcon = bar.querySelector('.duet-titlebar-theme-icon');
  const syncThemeIcon = () => {
    let cur = 'dark';
    try { cur = localStorage.getItem('duet_landing_theme') || localStorage.getItem('duet_home_theme') || 'dark'; } catch { /* ignore */ }
    if (themeIcon) themeIcon.textContent = cur === 'light' ? '☾' : '☀';
  };
  syncThemeIcon();
  setInterval(syncThemeIcon, 1500);
  const badge = bar.querySelector('.duet-titlebar-badge');
  const syncBadge = () => {
    const count = document.querySelector('.studio-alert-count')?.textContent?.trim();
    if (badge) { badge.hidden = !count; badge.textContent = count || ''; }
  };
  syncBadge();
  new MutationObserver(syncBadge).observe(document.body, { childList: true, subtree: true, characterData: true });
  const dragArea = bar.querySelector('.duet-titlebar-drag');
  dragArea.addEventListener('pointerdown', async (event) => {
    if (event.button !== 0 || event.target.closest('button')) return;
    try { await (await currentWindow()).startDragging(); } catch { /* browser preview */ }
  });
  dragArea.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) return;
    void runWindowAction('maximize');
  });
}

const DOCK_KEY = 'duet-dock-pos';

function dockMoveTarget(bar) {
  // The dock bar lives inside the fixed .studio-room container (with the
  // video). Moving only the bar tears it away from the player; move the
  // whole container when present, otherwise the bar itself.
  return bar.closest('.studio-room') || bar;
}

function clampDockPosition(el, x, y) {
  const width = el.offsetWidth || 0;
  const height = el.offsetHeight || 0;
  const maxX = Math.max(8, window.innerWidth - width - 8);
  const maxY = Math.max(48, window.innerHeight - height - 8);
  return {
    x: Math.min(Math.max(8, x), maxX),
    y: Math.min(Math.max(48, y), maxY),
  };
}

function placeDock(el, x, y) {
  const clamped = clampDockPosition(el, x, y);
  el.dataset.duetDockMoved = 'true';
  el.style.setProperty('--duet-dock-x', `${clamped.x}px`);
  el.style.setProperty('--duet-dock-y', `${clamped.y}px`);
  return clamped;
}

function resetDock(el) {
  delete el.dataset.duetDockMoved;
  el.style.removeProperty('--duet-dock-x');
  el.style.removeProperty('--duet-dock-y');
}

let dockResizeTimer = null;
function installDockResizeClamp() {
  if (window.__duetDockResizeClamp) return;
  window.__duetDockResizeClamp = true;
  window.addEventListener('resize', () => {
    clearTimeout(dockResizeTimer);
    dockResizeTimer = setTimeout(() => {
      document.querySelectorAll('[data-duet-dock-moved="true"]').forEach((el) => {
        const rect = el.getBoundingClientRect();
        placeDock(el, rect.left, rect.top);
      });
    }, 120);
  });
}

function installDockDrag() {
  installDockResizeClamp();
  const apply = (bar) => {
    const target = dockMoveTarget(bar);
    bar.dataset.duetStandalone = target === bar ? 'true' : 'false';
    if (bar.dataset.dragReady) return;
    bar.dataset.dragReady = '1';
    bar.title = bar.title || 'Drag the grip on the left to move the player. Double-click to reset.';
    // Restore a saved position, clamped into the current viewport (the
    // window may be smaller than when the position was saved).
    try {
      const saved = JSON.parse(localStorage.getItem(DOCK_KEY) || 'null');
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        requestAnimationFrame(() => placeDock(dockMoveTarget(bar), saved.x, saved.y));
      }
    } catch { /* ignore */ }
    let drag = null;
    const endDrag = (event) => {
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      const el = drag.el;
      drag = null;
      const rect = el.getBoundingClientRect();
      const clamped = placeDock(el, rect.left, rect.top);
      try { localStorage.setItem(DOCK_KEY, JSON.stringify(clamped)); } catch { /* ignore */ }
    };
    bar.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      // Grab area: the grip zone on the bar's left edge, or any non-button
      // part of the bar/title. Buttons keep their normal click behaviour.
      const rect = bar.getBoundingClientRect();
      const inGripZone = event.clientX - rect.left <= 34;
      if (!inGripZone && event.target.closest('button, a, input, select, textarea')) return;
      const el = dockMoveTarget(bar);
      const elRect = el.getBoundingClientRect();
      drag = { pointerId: event.pointerId, el, dx: event.clientX - elRect.left, dy: event.clientY - elRect.top };
      try { bar.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      event.preventDefault();
    });
    bar.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      placeDock(drag.el, event.clientX - drag.dx, event.clientY - drag.dy);
    });
    bar.addEventListener('pointerup', endDrag);
    bar.addEventListener('pointercancel', endDrag);
    bar.addEventListener('dblclick', (event) => {
      if (event.target.closest('button, a, input, select, textarea')) return;
      try { localStorage.removeItem(DOCK_KEY); } catch { /* ignore */ }
      resetDock(dockMoveTarget(bar));
    });
  };
  const scan = () => document.querySelectorAll('.room-dock-bar').forEach(apply);
  scan();
  // Scoped + debounced: React mutates the DOM constantly (progress, chat,
  // queue). Only rescan when a dock bar was actually added, coalesced to
  // one scan per frame — never a full querySelectorAll per mutation.
  let scanQueued = false;
  const queueScan = () => {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => { scanQueued = false; scan(); });
  };
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType === 1
          && (node.classList?.contains('room-dock-bar') || node.querySelector?.('.room-dock-bar'))) {
          queueScan();
          return;
        }
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

function warmBackend() {
  if (!isDesktopApp) return;
  try { fetch('https://duet-backend-x9tm.onrender.com/health', { mode: 'no-cors' }).catch(() => {}); } catch { /* offline */ }
}

/* ---- updates ---- */

let updateCheckInFlight = null;
async function checkForUpdate() {
  if (!updateCheckInFlight) {
    updateCheckInFlight = (async () => {
      const { check } = await import('@tauri-apps/plugin-updater');
      return check();
    })().finally(() => { updateCheckInFlight = null; });
  }
  return updateCheckInFlight;
}

// Mirror of the splash window's flag: while a Settings-triggered update
// downloads/installs, Rust must treat Duet as updating (tray Quit and
// splash close are held, "open Duet" focuses the update window) so the
// installer is never interrupted by quitting mid-install.
async function setUpdatingFlag(updating) {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_updating', { updating });
  } catch { /* older shell / browser preview */ }
}

let lastNotifiedUpdateVersion = null;
function installPeriodicUpdateCheck() {
  if (!isDesktopApp || window.__duetPeriodicUpdateCheck) return;
  window.__duetPeriodicUpdateCheck = true;
  const SIX_HOURS = 6 * 60 * 60 * 1000;
  setInterval(async () => {
    try {
      const update = await checkForUpdate();
      if (update && update.version !== lastNotifiedUpdateVersion) {
        lastNotifiedUpdateVersion = update.version;
        await notifyDesktop(
          'Duet update available',
          `Version ${update.version} is ready. Open Desktop settings and choose "Check for updates" to install it.`,
        );
      }
    } catch { /* silent: offline / browser preview */ }
  }, SIX_HOURS);
}

export function initDesktopExperience() {
  if (!isDesktopApp || typeof document === 'undefined') return;
  if (window.__duetDesktopExperience) return;
  window.__duetDesktopExperience = true;
  warmBackend();
  void getDesktopVersion();
  document.documentElement.classList.add('duet-desktop');
  const syncLobbyClass = () => document.documentElement.classList.toggle(
    'duet-lobby-page', /^\/studio\/?$/.test(window.location.pathname));
  syncLobbyClass();
  window.addEventListener('popstate', syncLobbyClass);
  document.addEventListener('duet:navigate', () => setTimeout(syncLobbyClass, 0));
  setInterval(syncLobbyClass, 1000);
  installNotifyListener();
  installTitlebar();
  installDockDrag();
  installPeriodicUpdateCheck();
  import('@tauri-apps/api/event').then(({ listen }) =>
    listen('duet-end-room', () => window.dispatchEvent(new Event('duet-end-room')))).catch(() => {});
  installErrorLog();
  void installDeepLinks();
  void installWindowMemory();
  installLastRoomPrompt();
  installPipWatcher();
  document.body.classList.add('duet-desktop');

  // Hover glow origin only, coalesced to one update per animation frame.
  // The old version also wrote --duet-tx/--duet-ty translations on every
  // pointermove event; the button then moved under the cursor, fired
  // pointerout (resetting the vars), moved back, and oscillated — the
  // visible "everything glitching" flicker. No translation vars anymore.
  let hoverFrame = null;
  let hoverEvent = null;
  document.addEventListener('pointermove', (event) => {
    hoverEvent = event;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = null;
      const e = hoverEvent;
      hoverEvent = null;
      if (!e) return;
      const target = e.target.closest?.('button, a, .room-queue-row, .room-lobby-person, .studio-rail nav a');
      if (!target || target.closest('.duet-titlebar, .duet-settings-overlay, .room-dock-bar')) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--duet-mx', `${e.clientX - rect.left}px`);
      target.style.setProperty('--duet-my', `${e.clientY - rect.top}px`);
    });
  }, { passive: true });

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('button');
    if (!button || button.disabled
      || button.closest('.room-desktop-tabs, dialog, .duet-titlebar, .duet-settings-overlay, .room-dock-bar')) return;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      button.animate([
        { transform: 'translateY(1px) scale(.96)' },
        { transform: 'translateY(-3px) scale(1.04)', offset: 0.45 },
        { transform: 'translateY(0) scale(1)' },
      ], { duration: 340, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    }
    sparkle(event.clientX, event.clientY, true);
  }, true);

  // External links open in the user's browser, not inside the app shell.
  document.addEventListener('click', async (event) => {
    const link = event.target.closest?.('a[href^="http"]');
    if (!link) return;
    try {
      const url = new URL(link.href);
      if (url.origin === window.location.origin) return;
      event.preventDefault();
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url.href);
    } catch { /* keep normal navigation as fallback */ }
  });
}


/* ---- v0.3.0 desktop improvements ---- */

function readJson(key, fallback = null) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}

export function installErrorLog() {
  if (window.__duetErrorLog) return;
  window.__duetErrorLog = true;
  const record = (kind, message, stack = '') => {
    try {
      const log = readJson('duet-error-log', []);
      log.push({ at: new Date().toISOString(), kind, message: String(message || '').slice(0, 500), stack: String(stack || '').slice(0, 1000), path: location.pathname, version: DESKTOP_VERSION });
      localStorage.setItem('duet-error-log', JSON.stringify(log.slice(-30)));
    } catch { /* storage full */ }
  };
  window.addEventListener('error', (e) => record('error', e.message, e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => record('rejection', e.reason?.message || e.reason, e.reason?.stack));
}

async function handleDesktopAuthCallback(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return false; }
  if (url.protocol !== 'duet:' || url.hostname !== 'auth-callback') return false;
  const query = url.searchParams;
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const error = query.get('error_code') || hash.get('error_code') || query.get('error') || hash.get('error');
  try {
    const win = await currentWindow();
    await win.show(); await win.unminimize(); await win.setFocus();
  } catch { /* ignore */ }
  if (error) { window.location.assign(`/?error_code=${encodeURIComponent(error)}`); return true; }
  try {
    const { accountClient } = await import('../services/accountClient.js');
    const { auth } = await accountClient();
    const code = query.get('code');
    const accessToken = hash.get('access_token');
    const refreshToken = hash.get('refresh_token');
    const result = code
      ? await auth.exchangeCodeForSession(code)
      : await auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (result.error) throw result.error;
    window.location.assign('/profile');
  } catch {
    window.location.assign('/?error_code=session_failed');
  }
  return true;
}

const handledDeepLinks = new Set();
function deepLinkAlreadyHandled(rawUrl) {
  if (handledDeepLinks.has(rawUrl)) return true;
  try {
    const stored = JSON.parse(sessionStorage.getItem('duet-handled-deep-links') || '[]');
    if (Array.isArray(stored) && stored.includes(rawUrl)) {
      handledDeepLinks.add(rawUrl);
      return true;
    }
  } catch { /* ignore */ }
  return false;
}

function markDeepLinkHandled(rawUrl) {
  handledDeepLinks.add(rawUrl);
  try {
    const stored = JSON.parse(sessionStorage.getItem('duet-handled-deep-links') || '[]');
    const list = Array.isArray(stored) ? stored : [];
    if (!list.includes(rawUrl)) list.push(rawUrl);
    sessionStorage.setItem('duet-handled-deep-links', JSON.stringify(list.slice(-20)));
  } catch { /* ignore */ }
}

function waitForSplashDone(timeoutMs = 15000) {
  // The splash window sets localStorage 'duet-splash-done' when it hands
  // over to the main window. Processing an auth deep link before that can
  // navigate a still-hidden main window and lose the session exchange, so
  // queue until the flag appears — but never wait longer than the timeout.
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = () => {
      let done = false;
      try { done = Boolean(localStorage.getItem('duet-splash-done')); } catch { done = true; }
      if (done || Date.now() - started >= timeoutMs) { resolve(); return; }
      setTimeout(poll, 250);
    };
    poll();
  });
}

async function installDeepLinks() {
  try {
    const deepLink = await import('@tauri-apps/plugin-deep-link');
    const queue = [];
    let flushing = null;
    const flush = () => {
      if (flushing) return flushing;
      flushing = (async () => {
        await waitForSplashDone();
        while (queue.length) {
          const rawUrl = queue.shift();
          if (deepLinkAlreadyHandled(rawUrl)) continue;
          markDeepLinkHandled(rawUrl);
          await handleDesktopAuthCallback(rawUrl);
        }
      })().finally(() => { flushing = null; });
      return flushing;
    };
    const handle = (urls) => {
      (urls || []).forEach((u) => {
        const rawUrl = String(u);
        if (!deepLinkAlreadyHandled(rawUrl) && !queue.includes(rawUrl)) queue.push(rawUrl);
      });
      if (queue.length) void flush();
    };
    await deepLink.onOpenUrl(handle);
    handle(await deepLink.getCurrent());
  } catch { /* browser preview / plugin unavailable */ }
}

async function installWindowMemory() {
  try {
    const { getCurrentWindow, PhysicalSize, PhysicalPosition } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    const saved = readJson('duet-window-state');
    // Maximized by default: tauri.conf.json creates the main window
    // maximized, and we re-assert it here in case the shell/OS restored it
    // normal. The one exception is an explicit user unmaximize from a
    // previous session (UNMAXIMIZED_KEY) — only then are the saved bounds
    // restored. Legacy saved state without the flag (from before the
    // maximized default) does not count as an explicit choice.
    // This runs while the main window is still hidden behind the splash,
    // so neither path flashes. Listeners are registered afterwards, so
    // these programmatic changes never record themselves as user choices.
    if (userExplicitlyUnmaximized()) {
      try {
        if (await win.isMaximized()) await win.unmaximize();
      } catch { /* ignore */ }
      if (saved?.width >= 600 && saved?.height >= 400) {
        // Clamp the restored geometry to the available screen area so a
        // window saved on a bigger/second monitor never opens off-screen.
        // screen.avail* is in CSS pixels; saved sizes are physical pixels.
        let scale = 1;
        try { scale = await win.scaleFactor() || 1; } catch { /* ignore */ }
        const availWidth = Math.max(320, Math.round((window.screen?.availWidth || 1280) * scale));
        const availHeight = Math.max(320, Math.round((window.screen?.availHeight || 800) * scale));
        const width = Math.min(Math.max(Math.round(saved.width), Math.min(900, availWidth)), availWidth);
        const height = Math.min(Math.max(Math.round(saved.height), Math.min(600, availHeight)), availHeight);
        await win.setSize(new PhysicalSize(width, height)).catch(() => {});
        if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
          const x = Math.min(Math.max(0, Math.round(saved.x)), Math.max(0, availWidth - width));
          const y = Math.min(Math.max(0, Math.round(saved.y)), Math.max(0, availHeight - height));
          await win.setPosition(new PhysicalPosition(x, y)).catch(() => {});
        }
      }
    } else {
      try {
        if (!(await win.isMaximized())) await win.maximize();
      } catch { /* ignore */ }
    }
    let timer;
    const save = async () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          if (await win.isMinimized()) return;
          if (await win.isMaximized()) {
            // Maximized again: clear any explicit-unmaximize choice and
            // keep the last normal bounds for a future restore-down.
            recordExplicitUnmaximized(false);
            const previous = readJson('duet-window-state', {});
            localStorage.setItem('duet-window-state', JSON.stringify({ ...previous, maximized: true }));
            return;
          }
          // Not maximized after startup restore: the user explicitly
          // unmaximized (button, double-click, OS drag/shortcut), so
          // remember that choice for the next launch.
          recordExplicitUnmaximized(true);
          // Save the INNER size: setSize() sets the inner size, so saving
          // outerSize() made the window grow by the frame size on every
          // restart. Position is still the outer position.
          const size = await win.innerSize();
          const pos = await win.outerPosition();
          localStorage.setItem('duet-window-state', JSON.stringify({
            width: size.width, height: size.height, x: pos.x, y: pos.y, maximized: false,
          }));
        } catch { /* ignore */ }
      }, 400);
    };
    await win.onResized(save);
    await win.onMoved(save);
  } catch { /* browser preview */ }
}

function installLastRoomPrompt() {
  let banner = null;
  let lastPath = null;
  let checkTimer = null;

  const removeBanner = () => { banner?.remove(); banner = null; };

  const check = () => {
    const last = readJson('duet-last-room');
    const eligible = Boolean(last?.code)
      && ['/', '/studio'].includes(location.pathname)
      && Date.now() - (last.at || 0) <= 7 * 24 * 3600 * 1000;
    if (!eligible) { removeBanner(); return; }
    if (banner?.isConnected && banner.dataset.code === String(last.code)) return;
    removeBanner();
    banner = document.createElement('div');
    banner.className = 'duet-last-room';
    banner.dataset.code = String(last.code);
    // Build with textContent — the room code comes from storage and must
    // never be interpolated into innerHTML.
    const label = document.createElement('span');
    label.append('Rejoin your last room ');
    const code = document.createElement('strong');
    code.textContent = String(last.code);
    label.append(code, '?');
    const rejoin = document.createElement('button');
    rejoin.type = 'button';
    rejoin.dataset.act = 'rejoin';
    rejoin.textContent = 'Rejoin';
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.dataset.act = 'dismiss';
    dismiss.setAttribute('aria-label', 'Dismiss');
    dismiss.textContent = '×';
    banner.append(label, rejoin, dismiss);
    banner.addEventListener('click', (event) => {
      const act = event.target.closest('button')?.dataset.act;
      if (act === 'rejoin') window.location.assign(`/room/${encodeURIComponent(last.code)}`);
      if (act === 'dismiss') {
        try { localStorage.removeItem('duet-last-room'); } catch { /* ignore */ }
        removeBanner();
      }
    });
    document.body.appendChild(banner);
  };

  const scheduleCheck = () => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(check, 150);
  };

  check();
  lastPath = location.pathname;
  // SPA navigation does not reload the page, so re-check on popstate and
  // poll the pathname (debounced, only acting when it actually changed).
  window.addEventListener('popstate', scheduleCheck);
  window.addEventListener('hashchange', scheduleCheck);
  setInterval(() => {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      scheduleCheck();
    }
  }, 800);
}

function installPipWatcher() {
  let pipVisible = false;
  let ticking = false;
  let modulesPromise = null;
  const loadModules = () => {
    // Cache the imports: re-importing two Tauri modules every second was
    // needless IPC/module churn on the main thread.
    if (!modulesPromise) {
      modulesPromise = Promise.all([
        import('@tauri-apps/api/window'),
        import('@tauri-apps/api/webviewWindow'),
      ]);
    }
    return modulesPromise;
  };
  setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const [{ getCurrentWindow }, { WebviewWindow }] = await loadModules();
      const minimized = await getCurrentWindow().isMinimized();
      const now = readJson('duet-now-playing');
      const playing = Boolean(now?.playing && Date.now() - (now.at || 0) < 15000);
      const pip = await WebviewWindow.getByLabel('pip');
      if (!pip) return;
      if (minimized && playing && !pipVisible) { await pip.show(); pipVisible = true; }
      if (!minimized && pipVisible) { await pip.hide(); pipVisible = false; }
    } catch { /* browser preview */ } finally { ticking = false; }
  }, 1000);
}

export function openDesktopSettings() {
  document.querySelector('.duet-settings-overlay')?.remove();
  const previouslyFocused = document.activeElement;
  const overlay = document.createElement('div');
  overlay.className = 'duet-settings-overlay';
  const notifOn = desktopNotificationsEnabled();
  const errors = readJson('duet-error-log', []);
  overlay.innerHTML = `
    <div class="duet-settings-panel" role="dialog" aria-modal="true" aria-label="Desktop settings">
      <div class="duet-settings-head"><h2>Duet desktop settings</h2>
        <button type="button" data-act="close" aria-label="Close settings">×</button></div>
      <p class="duet-settings-version">Version …</p>
      <label class="duet-settings-row"><span>Start Duet with Windows</span>
        <input type="checkbox" data-set="autostart" disabled /></label>
      <label class="duet-settings-row"><span>Windows notifications</span>
        <input type="checkbox" data-set="notifications" ${notifOn ? 'checked' : ''} /></label>
      <div class="duet-settings-actions">
        <button type="button" data-act="test-notif">Send test notification</button>
        <button type="button" data-act="check-update">Check for updates</button>
        <button type="button" data-act="copy-errors">Copy error report</button>
      </div>
      <p class="duet-settings-status" role="status"></p>
    </div>`;
  document.body.appendChild(overlay);
  const status = overlay.querySelector('.duet-settings-status');
  const autostartBox = overlay.querySelector('[data-set="autostart"]');
  const closeButton = overlay.querySelector('[data-act="close"]');
  const copyErrorsButton = overlay.querySelector('[data-act="copy-errors"]');
  copyErrorsButton.textContent = `Copy error report (${errors.length})`;

  const closeSettings = () => {
    document.removeEventListener('keydown', onKeydown, true);
    overlay.remove();
    previouslyFocused?.focus?.();
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeSettings(); }
  };
  document.addEventListener('keydown', onKeydown, true);
  closeButton.focus();

  void getDesktopVersion().then((version) => {
    const el = overlay.querySelector('.duet-settings-version');
    if (el) el.textContent = `Version ${version}`;
  });

  // Disabled until isEnabled() resolves, so a quick toggle can never race
  // the initial read and get overwritten by it.
  import('@tauri-apps/plugin-autostart')
    .then(async (plugin) => {
      autostartBox.checked = await plugin.isEnabled();
      autostartBox.disabled = false;
    })
    .catch(() => { autostartBox.disabled = true; });

  overlay.addEventListener('change', async (event) => {
    const key = event.target.dataset.set;
    if (key === 'notifications') {
      localStorage.setItem('duet-desktop-notifications', event.target.checked ? 'on' : 'off');
      status.textContent = event.target.checked ? 'Notifications on.' : 'Notifications off.';
    }
    if (key === 'autostart') {
      try {
        const plugin = await import('@tauri-apps/plugin-autostart');
        if (event.target.checked) await plugin.enable(); else await plugin.disable();
        status.textContent = event.target.checked ? 'Duet will start with Windows.' : 'Autostart off.';
      } catch { status.textContent = 'Autostart is only available in the installed app.'; event.target.checked = false; }
    }
  });

  overlay.addEventListener('click', async (event) => {
    const act = event.target.closest('button')?.dataset.act;
    if (!act) return;
    if (act === 'close') closeSettings();
    if (act === 'test-notif') {
      const ok = await notifyDesktop('Duet test notification', 'Notifications are working. Click to open Duet.', { type: 'test', context: 'Windows notification panel', route: '/studio' });
      status.textContent = ok ? 'Test notification sent — check Windows notifications.' : 'Could not send. Check Windows notification permission for Duet.';
    }
    if (act === 'check-update') {
      const button = event.target.closest('button');
      button.disabled = true;
      status.textContent = 'Checking for updates…';
      let updatingFlagSet = false;
      try {
        const update = await checkForUpdate();
        if (!update) {
          status.textContent = 'You are up to date.';
          return;
        }
        status.textContent = `Update ${update.version} found. Downloading…`;
        await setUpdatingFlag(true);
        updatingFlagSet = true;
        let downloaded = 0;
        let total = 0;
        await update.downloadAndInstall((progressEvent) => {
          if (progressEvent.event === 'Started') total = progressEvent.data.contentLength || 0;
          if (progressEvent.event === 'Progress') {
            downloaded += progressEvent.data.chunkLength;
            status.textContent = total > 0
              ? `Downloading update ${update.version}… ${Math.min(100, Math.round((downloaded / total) * 100))}%`
              : `Downloading update ${update.version}…`;
          }
          if (progressEvent.event === 'Finished') status.textContent = 'Update installed. Restarting Duet…';
        });
        status.textContent = 'Update installed. Restarting Duet…';
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
      } catch (error) {
        status.textContent = `Update failed: ${error?.message || error || 'update check is only available in the installed app.'}`;
      } finally {
        // Always release the updating flag, even when the download or
        // install throws, so tray Quit is never held forever.
        if (updatingFlagSet) await setUpdatingFlag(false);
        button.disabled = false;
      }
    }
    if (act === 'copy-errors') {
      const version = await getDesktopVersion();
      const report = JSON.stringify({ version, at: new Date().toISOString(), errors: readJson('duet-error-log', []) }, null, 2);
      try { await navigator.clipboard.writeText(report); status.textContent = 'Error report copied. Paste it to Diana/Sumit to share.'; }
      catch { status.textContent = 'Could not copy automatically.'; }
    }
  });
  overlay.addEventListener('pointerdown', (event) => { if (event.target === overlay) closeSettings(); });
}
