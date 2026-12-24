// Desktop-only behaviour. The live website never activates this module's
// effects because VITE_DUET_DESKTOP is only set by the Tauri build scripts
// and the Tauri runtime globals only exist inside the desktop shell.
export const isDesktopApp = import.meta.env.VITE_DUET_DESKTOP === '1'
  || (typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__));

export const DESKTOP_VERSION = '0.3.0';
export const DESKTOP_AUTH_REDIRECT = 'duet://auth-callback';
export const publicOrigin = isDesktopApp ? 'https://duet-music-app.pages.dev' : window.location.origin;

let notificationPermission; // undefined = unknown, true/false = final answer

export function desktopNotificationsEnabled() {
  try { return localStorage.getItem('duet-desktop-notifications') !== 'off'; } catch { return true; }
}

let notificationClickReady = false;
async function installNotificationClick(plugin) {
  if (notificationClickReady || typeof plugin.onAction !== 'function') return;
  notificationClickReady = true;
  try {
    await plugin.onAction(async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        await win.show(); await win.unminimize(); await win.setFocus();
      } catch { /* browser preview */ }
    });
  } catch { /* older plugin */ }
}

export async function notifyDesktop(title, body) {
  if (!isDesktopApp || !desktopNotificationsEnabled()) return false;
  try {
    const plugin = await import('@tauri-apps/plugin-notification');
    void installNotificationClick(plugin);
    if (notificationPermission === undefined) {
      notificationPermission = await plugin.isPermissionGranted();
      if (!notificationPermission) {
        notificationPermission = (await plugin.requestPermission()) === 'granted';
      }
    }
    if (!notificationPermission) return false;
    plugin.sendNotification({ title, body });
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


function installTitlebar() {
  if (document.querySelector('.duet-titlebar')) return;
  const bar = document.createElement('div');
  bar.className = 'duet-titlebar';
  bar.innerHTML = `
    <div class="duet-titlebar-drag" data-tauri-drag-region>
      <button type="button" class="duet-titlebar-brand" data-action="home" aria-label="Duet home">
        <span class="duet-titlebar-logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        <strong>Duet</strong><span class="duet-titlebar-tag">One song. Same second.</span>
      </button>
    </div>
    <div class="duet-titlebar-controls">
      <button type="button" data-action="settings" aria-label="Desktop settings" title="Desktop settings">⚙</button>
      <button type="button" data-action="minimize" aria-label="Minimize">−</button>
      <button type="button" data-action="maximize" aria-label="Maximize">▢</button>
      <button type="button" data-action="close" aria-label="Close to tray">×</button>
    </div>`;
  document.body.prepend(bar);
  bar.addEventListener('click', async (event) => {
    const action = event.target.closest('button')?.dataset.action;
    if (!action) return;
    if (action === 'home') { window.location.assign('/'); return; }
    if (action === 'settings') { openDesktopSettings(); return; }
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      if (action === 'minimize') await win.minimize();
      if (action === 'maximize') await win.toggleMaximize();
      if (action === 'close') await win.close();
    } catch { /* browser preview */ }
  });
}


function installDockDrag() {
  const KEY = 'duet-dock-pos';
  const apply = (bar) => {
    if (bar.dataset.dragReady) return;
    bar.dataset.dragReady = '1';
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved) { bar.style.left = saved.x + 'px'; bar.style.top = saved.y + 'px'; bar.style.right = 'auto'; bar.style.bottom = 'auto'; }
    } catch { /* ignore */ }
    let drag = null;
    bar.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button')) return;
      const rect = bar.getBoundingClientRect();
      drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      bar.setPointerCapture(event.pointerId);
    });
    bar.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const x = Math.min(Math.max(8, event.clientX - drag.dx), window.innerWidth - bar.offsetWidth - 8);
      const y = Math.min(Math.max(48, event.clientY - drag.dy), window.innerHeight - bar.offsetHeight - 8);
      bar.style.left = x + 'px'; bar.style.top = y + 'px'; bar.style.right = 'auto'; bar.style.bottom = 'auto';
    });
    bar.addEventListener('pointerup', () => {
      if (!drag) return;
      drag = null;
      const rect = bar.getBoundingClientRect();
      localStorage.setItem(KEY, JSON.stringify({ x: rect.left, y: rect.top }));
    });
    bar.addEventListener('dblclick', () => {
      localStorage.removeItem(KEY);
      bar.style.left = ''; bar.style.top = ''; bar.style.right = ''; bar.style.bottom = '';
    });
  };
  const scan = () => document.querySelectorAll('.room-dock-bar').forEach(apply);
  scan();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
}

function warmBackend() {
  try { fetch('https://duet-backend-x9tm.onrender.com/health', { mode: 'no-cors' }).catch(() => {}); } catch { /* offline */ }
}

export function initDesktopExperience() {
  warmBackend();
  if (!isDesktopApp || typeof document === 'undefined') return;
  document.documentElement.classList.add('duet-desktop');
  installTitlebar();
  installDockDrag();
  import('@tauri-apps/api/event').then(({ listen }) =>
    listen('duet-end-room', () => window.dispatchEvent(new Event('duet-end-room')))).catch(() => {});
  installErrorLog();
  void installDeepLinks();
  void installWindowMemory();
  installLastRoomPrompt();
  installPipWatcher();
  document.body.classList.add('duet-desktop');

  document.addEventListener('pointermove', (event) => {
    const target = event.target.closest?.('button, a, .room-queue-row, .room-lobby-person, .studio-rail nav a');
    if (target) {
      const rect = target.getBoundingClientRect();
      const x = (event.clientX - rect.left) / Math.max(rect.width, 1) - 0.5;
      const y = (event.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
      target.style.setProperty('--duet-mx', `${event.clientX - rect.left}px`);
      target.style.setProperty('--duet-my', `${event.clientY - rect.top}px`);
      target.style.setProperty('--duet-tx', `${x * 3}px`);
      target.style.setProperty('--duet-ty', `${y * 2}px`);
    }
  }, { passive: true });

  document.addEventListener('pointerout', (event) => {
    const target = event.target.closest?.('button, a, .room-queue-row, .room-lobby-person');
    target?.style.setProperty('--duet-tx', '0px');
    target?.style.setProperty('--duet-ty', '0px');
  }, true);

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('button');
    if (!button || button.disabled || button.closest('.room-desktop-tabs, dialog')) return;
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
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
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

async function installDeepLinks() {
  try {
    const deepLink = await import('@tauri-apps/plugin-deep-link');
    const handle = (urls) => { (urls || []).forEach((u) => void handleDesktopAuthCallback(u)); };
    await deepLink.onOpenUrl(handle);
    handle(await deepLink.getCurrent());
  } catch { /* browser preview / plugin unavailable */ }
}

async function installWindowMemory() {
  try {
    const { getCurrentWindow, PhysicalSize, PhysicalPosition } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    const saved = readJson('duet-window-state');
    if (saved?.width >= 900 && saved?.height >= 600) {
      await win.setSize(new PhysicalSize(saved.width, saved.height)).catch(() => {});
      if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        await win.setPosition(new PhysicalPosition(saved.x, saved.y)).catch(() => {});
      }
    }
    let timer;
    const save = async () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          if (await win.isMinimized() || await win.isMaximized()) return;
          const size = await win.outerSize();
          const pos = await win.outerPosition();
          localStorage.setItem('duet-window-state', JSON.stringify({ width: size.width, height: size.height, x: pos.x, y: pos.y }));
        } catch { /* ignore */ }
      }, 400);
    };
    await win.onResized(save);
    await win.onMoved(save);
  } catch { /* browser preview */ }
}

function installLastRoomPrompt() {
  const last = readJson('duet-last-room');
  if (!last?.code || !['/', '/studio'].includes(location.pathname)) return;
  if (Date.now() - (last.at || 0) > 7 * 24 * 3600 * 1000) return;
  const banner = document.createElement('div');
  banner.className = 'duet-last-room';
  banner.innerHTML = `<span>Rejoin your last room <strong>${last.code}</strong>?</span>
    <button type="button" data-act="rejoin">Rejoin</button>
    <button type="button" data-act="dismiss" aria-label="Dismiss">×</button>`;
  document.body.appendChild(banner);
  banner.addEventListener('click', (event) => {
    const act = event.target.closest('button')?.dataset.act;
    if (act === 'rejoin') window.location.assign(`/room/${encodeURIComponent(last.code)}`);
    if (act === 'dismiss') { localStorage.removeItem('duet-last-room'); banner.remove(); }
  });
}

function installPipWatcher() {
  let pipVisible = false;
  setInterval(async () => {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const minimized = await getCurrentWindow().isMinimized();
      const now = readJson('duet-now-playing');
      const playing = Boolean(now?.playing && Date.now() - (now.at || 0) < 15000);
      const pip = await WebviewWindow.getByLabel('pip');
      if (!pip) return;
      if (minimized && playing && !pipVisible) { await pip.show(); pipVisible = true; }
      if (!minimized && pipVisible) { await pip.hide(); pipVisible = false; }
    } catch { /* browser preview */ }
  }, 1000);
}

export function openDesktopSettings() {
  document.querySelector('.duet-settings-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'duet-settings-overlay';
  const notifOn = desktopNotificationsEnabled();
  const errors = readJson('duet-error-log', []);
  overlay.innerHTML = `
    <div class="duet-settings-panel" role="dialog" aria-modal="true" aria-label="Desktop settings">
      <div class="duet-settings-head"><h2>Duet desktop settings</h2>
        <button type="button" data-act="close" aria-label="Close settings">×</button></div>
      <p class="duet-settings-version">Version ${DESKTOP_VERSION}</p>
      <label class="duet-settings-row"><span>Start Duet with Windows</span>
        <input type="checkbox" data-set="autostart" /></label>
      <label class="duet-settings-row"><span>Windows notifications</span>
        <input type="checkbox" data-set="notifications" ${notifOn ? 'checked' : ''} /></label>
      <div class="duet-settings-actions">
        <button type="button" data-act="test-notif">Send test notification</button>
        <button type="button" data-act="check-update">Check for updates</button>
        <button type="button" data-act="copy-errors">Copy error report (${errors.length})</button>
      </div>
      <p class="duet-settings-status" role="status"></p>
    </div>`;
  document.body.appendChild(overlay);
  const status = overlay.querySelector('.duet-settings-status');
  const autostartBox = overlay.querySelector('[data-set="autostart"]');
  import('@tauri-apps/plugin-autostart')
    .then(async (plugin) => { autostartBox.checked = await plugin.isEnabled(); })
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
    if (act === 'close') overlay.remove();
    if (act === 'test-notif') {
      const ok = await notifyDesktop('Duet test notification', 'Notifications are working. Click to open Duet.');
      status.textContent = ok ? 'Test notification sent — check Windows notifications.' : 'Could not send. Check Windows notification permission for Duet.';
    }
    if (act === 'check-update') {
      status.textContent = 'Checking for updates…';
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check();
        status.textContent = update ? `Update ${update.version} found. Restart Duet to install it from the splash screen.` : 'You are up to date.';
      } catch { status.textContent = 'Update check is only available in the installed app.'; }
    }
    if (act === 'copy-errors') {
      const report = JSON.stringify({ version: DESKTOP_VERSION, at: new Date().toISOString(), errors: readJson('duet-error-log', []) }, null, 2);
      try { await navigator.clipboard.writeText(report); status.textContent = 'Error report copied. Paste it to Diana/Sumit to share.'; }
      catch { status.textContent = 'Could not copy automatically.'; }
    }
  });
  overlay.addEventListener('pointerdown', (event) => { if (event.target === overlay) overlay.remove(); });
}
