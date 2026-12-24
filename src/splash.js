import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

const status = document.getElementById('status');
const bar = document.getElementById('bar');
const fill = document.getElementById('fill');
const openAnyway = document.getElementById('open-anyway');

const CHECK_TIMEOUT_MS = 8000;
const OPEN_ANYWAY_AFTER_MS = 6000;
const FALLBACK_OPEN_AFTER_MS = 25000;
const DOWNLOAD_STALL_MS = 30000;
// Set right before a silent (autostart) update installs. The installer /
// relaunch starts a fresh process without the `--minimized` argument, so
// this flag is how the next splash run knows to stay hidden in the tray.
// It is consumed on startup and cleared by every openApp() path, so it only
// survives a successful install + restart. The short expiry bounds the
// damage if the app is killed mid-download: at worst one manual launch
// within 5 minutes starts in the tray (tray click still opens Duet).
const MINIMIZED_RELAUNCH_KEY = 'duet-minimized-relaunch';
const MINIMIZED_RELAUNCH_MAX_AGE_MS = 5 * 60 * 1000;

let opened = false;
let installing = false;
let minimizedStart = false;
let buttonTimer = null;
let fallbackTimer = null;
let stallTimer = null;

function logError(error) {
  try {
    const message = error instanceof Error ? error.message : String(error ?? 'Unknown updater error');
    let log = [];
    try {
      const parsed = JSON.parse(localStorage.getItem('duet-error-log') || '[]');
      if (Array.isArray(parsed)) log = parsed;
    } catch { /* corrupted log: start fresh rather than lose this error */ }
    log.push({ at: new Date().toISOString(), message: message.slice(0, 500), source: 'updater' });
    localStorage.setItem('duet-error-log', JSON.stringify(log.slice(-30)));
  } catch { /* storage unavailable: never block opening Duet */ }
}

async function setUpdating(updating) {
  try { await invoke('set_updating', { updating }); } catch { /* older shell */ }
}

function clearTimers() {
  if (buttonTimer) clearTimeout(buttonTimer);
  if (fallbackTimer) clearTimeout(fallbackTimer);
  if (stallTimer) clearTimeout(stallTimer);
  buttonTimer = fallbackTimer = stallTimer = null;
}

async function openApp() {
  if (opened) return;
  opened = true;
  installing = false;
  clearTimers();
  try { localStorage.removeItem(MINIMIZED_RELAUNCH_KEY); } catch { /* ignore */ }
  // The main window's deep-link queue waits for this before handling
  // duet://auth-callback, so set it before showing main.
  try { localStorage.setItem('duet-splash-done', String(Date.now())); } catch { /* ignore */ }
  void setUpdating(false);
  if (!minimizedStart) {
    try {
      const main = await WebviewWindow.getByLabel('main');
      if (main) { await main.show(); await main.setFocus(); }
    } catch (error) {
      // Log it, but still close the splash: Duet stays reachable from the
      // tray / a second launch instead of trapping the user here.
      logError(error);
    }
  }
  try {
    await getCurrentWindow().destroy();
  } catch {
    try { await getCurrentWindow().close(); } catch { /* nothing else to try */ }
  }
}

// (Re)arm the download stall watchdog. Called on every download event; if
// no event arrives for DOWNLOAD_STALL_MS the download is treated as hung.
// There is no updater abort API, so opening Duet (which destroys this
// webview) is the abort.
function armStallWatchdog() {
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = setTimeout(() => {
    if (opened || !installing) return;
    logError(new Error(`Update download stalled: no progress for ${DOWNLOAD_STALL_MS / 1000}s`));
    status.textContent = 'Update stalled — opening Duet…';
    void openApp();
  }, DOWNLOAD_STALL_MS);
}

function consumeMinimizedRelaunchFlag() {
  try {
    const at = Number(localStorage.getItem(MINIMIZED_RELAUNCH_KEY) || 0);
    localStorage.removeItem(MINIMIZED_RELAUNCH_KEY);
    return at > 0 && Date.now() - at < MINIMIZED_RELAUNCH_MAX_AGE_MS;
  } catch {
    return false;
  }
}

openAnyway?.addEventListener('click', () => {
  // Never open main mid-install: the installer may be replacing files.
  // A hung download is still escaped by the stall watchdog.
  if (installing || opened) return;
  void openApp();
});

async function run() {
  // Escape hatches first, so they exist even if everything below hangs.
  buttonTimer = setTimeout(() => {
    if (!opened) openAnyway?.classList.add('on');
  }, OPEN_ANYWAY_AFTER_MS);
  fallbackTimer = setTimeout(() => {
    if (opened || installing) return;
    logError(new Error(`Update check did not finish within ${FALLBACK_OPEN_AFTER_MS / 1000}s`));
    void openApp();
  }, FALLBACK_OPEN_AFTER_MS);

  try {
    minimizedStart = consumeMinimizedRelaunchFlag()
      || await invoke('is_minimized_start').catch(() => false);
    if (minimizedStart) {
      // Autostart: stay invisible in the tray, but still check silently.
      try { await getCurrentWindow().hide(); } catch { /* Rust already hid it */ }
    }

    const update = await check({ timeout: CHECK_TIMEOUT_MS });
    if (opened) return; // fallback/button already opened Duet
    if (!update) {
      status.textContent = 'You are up to date. Opening Duet…';
      setTimeout(() => { void openApp(); }, 450);
      return;
    }

    installing = true;
    if (openAnyway) openAnyway.disabled = true;
    await setUpdating(true);
    status.textContent = `Updating Duet to ${update.version}…`;
    bar.classList.add('on');
    if (minimizedStart) {
      // Survive the installer/relaunch dropping `--minimized` (see above).
      // Cleared again by openApp() if anything below fails or stalls.
      try { localStorage.setItem(MINIMIZED_RELAUNCH_KEY, String(Date.now())); } catch { /* ignore */ }
    }
    let downloaded = 0;
    let total = 0;
    armStallWatchdog();
    await update.downloadAndInstall((event) => {
      armStallWatchdog();
      if (event.event === 'Started') total = event.data.contentLength || 0;
      if (event.event === 'Progress') {
        downloaded += event.data.chunkLength;
        if (total > 0) fill.style.width = `${Math.min(100, Math.round((downloaded / total) * 100))}%`;
      }
      if (event.event === 'Finished') fill.style.width = '100%';
    });
    if (stallTimer) clearTimeout(stallTimer);
    if (opened) return; // stall watchdog already opened Duet
    status.textContent = 'Update installed. Restarting Duet…';
    await relaunch();
    // relaunch() should exit this process; if it ever returns without
    // restarting, don't sit on the splash forever.
    setTimeout(() => {
      if (opened) return;
      logError(new Error('Update installed but relaunch did not restart Duet'));
      void openApp();
    }, 3000);
  } catch (error) {
    // Never trap the user on the splash screen if the update fails, but
    // don't fail silently either: log it and say so briefly.
    if (stallTimer) clearTimeout(stallTimer);
    installing = false;
    if (openAnyway) openAnyway.disabled = false;
    void setUpdating(false);
    logError(error);
    if (opened) return;
    status.textContent = 'Update failed — opening Duet…';
    setTimeout(() => { void openApp(); }, minimizedStart ? 0 : 900);
  }
}

void run();
