// Desktop-only behaviour. The live website never activates this module's
// effects because VITE_DUET_DESKTOP is only set by the Tauri build scripts
// and the Tauri runtime globals only exist inside the desktop shell.
export const isDesktopApp = import.meta.env.VITE_DUET_DESKTOP === '1'
  || (typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__));

let notificationPermission;

export async function notifyDesktop(title, body) {
  if (!isDesktopApp) return false;
  try {
    const plugin = await import('@tauri-apps/plugin-notification');
    if (!notificationPermission) {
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
  const count = burst ? 18 : 1;
  for (let i = 0; i < count; i += 1) {
    const el = document.createElement('span');
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const distance = burst ? 58 + Math.random() * 62 : 0;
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

export function initDesktopExperience() {
  if (!isDesktopApp || typeof document === 'undefined') return;
  document.documentElement.classList.add('duet-desktop');
  document.body.classList.add('duet-desktop');

  let lastTrail = 0;
  document.addEventListener('pointermove', (event) => {
    const target = event.target.closest?.('button, a, .room-queue-row, .room-lobby-person, .studio-rail nav a');
    if (target) {
      const rect = target.getBoundingClientRect();
      const x = (event.clientX - rect.left) / Math.max(rect.width, 1) - 0.5;
      const y = (event.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
      target.style.setProperty('--duet-mx', `${event.clientX - rect.left}px`);
      target.style.setProperty('--duet-my', `${event.clientY - rect.top}px`);
      target.style.setProperty('--duet-tx', `${x * 13}px`);
      target.style.setProperty('--duet-ty', `${y * 9}px`);
    }
    const now = performance.now();
    if (now - lastTrail > 55) {
      lastTrail = now;
      sparkle(event.clientX + Math.random() * 14 - 7, event.clientY + Math.random() * 10 - 5);
    }
  }, { passive: true });

  document.addEventListener('pointerleave', (event) => {
    const target = event.target.closest?.('button, a, .room-queue-row, .room-lobby-person');
    target?.style.setProperty('--duet-tx', '0px');
    target?.style.setProperty('--duet-ty', '0px');
  }, true);

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('button');
    if (!button || button.disabled) return;
    const rect = button.getBoundingClientRect();
    const ripple = document.createElement('span');
    const size = Math.max(rect.width, rect.height) * 2.4;
    ripple.className = 'duet-desktop-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left}px`;
    ripple.style.top = `${event.clientY - rect.top}px`;
    button.appendChild(ripple);
    window.setTimeout(() => ripple.remove(), 700);
    button.animate([
      { transform: 'translateY(3px) scale(.84) rotate(2deg)' },
      { transform: 'translateY(-12px) scale(1.24) rotate(-4deg)', offset: 0.42 },
      { transform: 'translateY(-5px) scale(1.08) rotate(1deg)', offset: 0.72 },
      { transform: 'translateY(-3px) scale(1.04) rotate(0deg)' },
    ], { duration: 620, easing: 'cubic-bezier(.34,1.56,.64,1)' });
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
