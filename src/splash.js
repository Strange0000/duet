import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

const status = document.getElementById('status');
const bar = document.getElementById('bar');
const fill = document.getElementById('fill');

async function openApp() {
  const main = await WebviewWindow.getByLabel('main');
  if (main) { await main.show(); await main.setFocus(); }
  await getCurrentWindow().close();
}

async function run() {
  try {
    const update = await check();
    if (!update) {
      status.textContent = 'You are up to date. Opening Duet…';
      setTimeout(openApp, 450);
      return;
    }
    status.textContent = `Updating Duet to ${update.version}…`;
    bar.classList.add('on');
    let downloaded = 0;
    let total = 0;
    await update.downloadAndInstall((event) => {
      if (event.event === 'Started') total = event.data.contentLength || 0;
      if (event.event === 'Progress') {
        downloaded += event.data.chunkLength;
        if (total > 0) fill.style.width = `${Math.min(100, Math.round((downloaded / total) * 100))}%`;
      }
      if (event.event === 'Finished') fill.style.width = '100%';
    });
    status.textContent = 'Update installed. Restarting Duet…';
    await relaunch();
  } catch {
    // Never trap the user on the splash screen if the update check fails.
    status.textContent = 'Opening Duet…';
    setTimeout(openApp, 350);
  }
}

run();
