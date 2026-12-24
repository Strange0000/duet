// Desktop-only behaviour. The live website never activates this module's
// effects because VITE_DUET_DESKTOP is only set by the Tauri build scripts
// and the Tauri runtime globals only exist inside the desktop shell.
export const isDesktopApp = import.meta.env.VITE_DUET_DESKTOP === '1'
  || (typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__));

export const publicOrigin = isDesktopApp ? 'https://duet-music-app.pages.dev' : window.location.origin;

let notificationPermission; // undefined = unknown, true/false = final answer

export async function notifyDesktop(title, body) {
  if (!isDesktopApp) return false;
  try {
    const plugin = await import('@tauri-apps/plugin-notification');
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
      <button type="button" data-action="minimize" aria-label="Minimize">−</button>
      <button type="button" data-action="maximize" aria-label="Maximize">▢</button>
      <button type="button" data-action="close" aria-label="Close to tray">×</button>
    </div>`;
  document.body.prepend(bar);
  bar.addEventListener('click', async (event) => {
    const action = event.target.closest('button')?.dataset.action;
    if (!action) return;
    if (action === 'home') { window.location.assign('/'); return; }
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      if (action === 'minimize') await win.minimize();
      if (action === 'maximize') await win.toggleMaximize();
      if (action === 'close') await win.close();
    } catch { /* browser preview */ }
  });
}

export function initDesktopExperience() {
  if (!isDesktopApp || typeof document === 'undefined') return;
  document.documentElement.classList.add('duet-desktop');
  installTitlebar();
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
