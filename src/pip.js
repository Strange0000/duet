import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

const title = document.getElementById('title');
const artist = document.getElementById('artist');
const art = document.getElementById('art');
const toggle = document.getElementById('toggle');
const next = document.getElementById('next');

// RoomView heartbeats duet-now-playing every 5s while a track is loaded
// (playing or paused) and removes it when the room ends. Anything older
// than this is a dead session — never keep showing its title/icon.
const STALE_MS = 20000;

art?.addEventListener('error', () => { art.removeAttribute('src'); });

function render() {
  let now = null;
  try { now = JSON.parse(localStorage.getItem('duet-now-playing') || 'null'); } catch { now = null; }
  const fresh = Boolean(now?.title && Date.now() - (now.at || 0) < STALE_MS);
  if (!fresh) {
    title.textContent = 'Duet';
    artist.textContent = 'Nothing playing';
    art.removeAttribute('src');
    toggle.textContent = '▶';
    toggle.disabled = true;
    toggle.title = 'Nothing is playing';
    next.disabled = true;
    next.title = 'Nothing is playing';
    return;
  }
  title.textContent = now.title;
  artist.textContent = now.artist || 'One song. Same second.';
  if (now.cover) art.src = now.cover;
  else art.removeAttribute('src');
  toggle.textContent = now.playing ? '⏸' : '▶';
  // Guests without transport control get disabled buttons with the reason,
  // not silently dead ones. Older payloads without the flags stay enabled.
  const canToggle = now.canToggle !== false;
  const canNext = now.canNext !== false;
  toggle.disabled = !canToggle;
  toggle.title = canToggle
    ? (now.playing ? 'Pause' : 'Play')
    : (now.toggleReason || 'Only the host can play or pause');
  toggle.setAttribute('aria-label', canToggle ? 'Play or pause' : toggle.title);
  next.disabled = !canNext;
  next.title = canNext ? 'Next song' : (now.nextReason || 'Only the host can skip songs');
  next.setAttribute('aria-label', canNext ? 'Next song' : next.title);
}

function command(action) {
  try { localStorage.setItem('duet-pip-command', JSON.stringify({ action, at: Date.now() })); } catch { /* ignore */ }
}

toggle.addEventListener('click', () => command('toggle'));
next.addEventListener('click', () => command('next'));
document.getElementById('restore').addEventListener('click', async () => {
  const main = await WebviewWindow.getByLabel('main');
  if (main) { await main.show(); await main.unminimize(); try { await main.maximize(); } catch { /* keep size */ } await main.setFocus(); }
  await getCurrentWindow().hide();
});
document.getElementById('hide').addEventListener('click', () => getCurrentWindow().hide());

// Drag from anywhere except the buttons. The old data-tauri-drag-region sat
// on .meta only and its children covered it, so the PiP could not be moved;
// startDragging needs core:window:allow-start-dragging (capabilities/pip.json).
document.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button')) return;
  getCurrentWindow().startDragging().catch(() => { /* browser preview */ });
});

// Alt+F4 / OS close must hide, not destroy: a destroyed PiP could not be
// recreated for the rest of the session (creating a webview window is not
// in the main capability), so the mini player silently never came back.
getCurrentWindow().onCloseRequested((event) => {
  event.preventDefault();
  getCurrentWindow().hide().catch(() => { /* ignore */ });
}).catch(() => { /* browser preview */ });

window.addEventListener('storage', render);
setInterval(render, 1000);
render();
