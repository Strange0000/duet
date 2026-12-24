import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

const title = document.getElementById('title');
const artist = document.getElementById('artist');
const art = document.getElementById('art');
const toggle = document.getElementById('toggle');

function render() {
  try {
    const now = JSON.parse(localStorage.getItem('duet-now-playing') || 'null');
    if (!now) return;
    title.textContent = now.title || 'Duet';
    artist.textContent = now.artist || 'One song. Same second.';
    if (now.cover) art.src = now.cover;
    toggle.textContent = now.playing ? '⏸' : '▶';
  } catch { /* ignore */ }
}

function command(action) {
  localStorage.setItem('duet-pip-command', JSON.stringify({ action, at: Date.now() }));
}

toggle.addEventListener('click', () => command('toggle'));
document.getElementById('next').addEventListener('click', () => command('next'));
document.getElementById('restore').addEventListener('click', async () => {
  const main = await WebviewWindow.getByLabel('main');
  if (main) { await main.show(); await main.unminimize(); await main.setFocus(); }
  await getCurrentWindow().hide();
});
document.getElementById('hide').addEventListener('click', () => getCurrentWindow().hide());

window.addEventListener('storage', render);
setInterval(render, 1000);
render();
