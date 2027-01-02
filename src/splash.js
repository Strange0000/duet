import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { splashManImage, splashWomanImage } from './assets-splash-pair.js';

// Splash v5 pair (same bundled cutouts as Android). Set before the
// update check so the pair paints with the first frame.
const pairMan = document.getElementById('pair-man');
const pairWoman = document.getElementById('pair-woman');
if (pairMan) pairMan.src = splashManImage;
if (pairWoman) pairWoman.src = splashWomanImage;

// Smooth start: animations are gated on body.ready (splash.html) and
// only begin once the pair + logo are decoded, so the first frame is
// the real first frame — no pop-in, no animation already half done
// by the time the images paint. A short timeout keeps a slow decode
// from ever holding the splash blank.
async function markSplashReady() {
  const imgs = [pairMan, pairWoman, document.querySelector('.logo')].filter(Boolean);
  try {
    await Promise.race([
      Promise.all(imgs.map((img) => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()))),
      new Promise((resolve) => setTimeout(resolve, 350)),
    ]);
  } catch { /* decode is best-effort */ }
  // Two frames so the browser has painted the hidden start state
  // before the transitions/animations begin.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.body?.classList.add('ready');
  }));
}
void markSplashReady();

const status = document.getElementById('status');
const bar = document.getElementById('bar');
const fill = document.getElementById('fill');
const openAnyway = document.getElementById('open-anyway');

const CHECK_TIMEOUT_MS = 8000;
// Splash v5 minimum hold, matching Android: silent ~2.8s, click to
// skip, short static hold for reduced motion. Autostart (minimized)
// never waits — the window is hidden in the tray.
const SPLASH_MIN_MS = 2800;
const SPLASH_REDUCED_MS = 900;
const splashStartedAt = Date.now();
function splashRemainingMs() {
  if (minimizedStart) return 0;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const total = reduced ? SPLASH_REDUCED_MS : SPLASH_MIN_MS;
  return Math.max(0, total - (Date.now() - splashStartedAt));
}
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
// True once the download has Finished and the installer is running.
// From that point nothing may open Duet or re-arm an escape timer:
// opening main / destroying this webview mid-install can corrupt it.
let installPhase = false;
// True after the stall watchdog fires during the download phase: the
// "Open anyway" button is re-enabled so the user can abandon a hung
// download, until progress resumes (or the install phase begins).
let downloadStalled = false;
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
  // Never open main while the installer is running. Callers that run
  // after a completed install (relaunch failure, error path) clear
  // installPhase first.
  if (opened || installPhase) return;
  opened = true;
  installing = false;
  downloadStalled = false;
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
    // Smooth exit: fade the splash out over the home window instead
    // of vanishing in one frame. Reduced motion skips the wait.
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      document.body?.classList.add('leaving');
      await new Promise((resolve) => setTimeout(resolve, 340));
    }
  }
  try {
    await getCurrentWindow().destroy();
  } catch {
    try { await getCurrentWindow().close(); } catch { /* nothing else to try */ }
  }
}

// (Re)arm the download stall watchdog. Called on download events; if no
// event arrives for DOWNLOAD_STALL_MS the download is treated as hung.
// First stall: re-enable "Open anyway" so the user can abandon the hung
// download (there is no updater abort API, so opening Duet, which
// destroys this webview, is the abort) or keep waiting. If it is still
// stalled after another DOWNLOAD_STALL_MS with no progress, open Duet
// automatically so an unattended/autostart launch is never trapped.
// Never armed on/after the download Finished event: once the installer
// is running (installPhase) a stall must not open Duet mid-install.
function armStallWatchdog() {
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = null;
  if (installPhase) return;
  stallTimer = setTimeout(() => {
    stallTimer = null;
    if (opened || !installing || installPhase) return;
    if (!downloadStalled) {
      downloadStalled = true;
      logError(new Error(`Update download stalled: no progress for ${DOWNLOAD_STALL_MS / 1000}s`));
      status.textContent = 'Update download is taking a long time. You can open Duet now, or keep waiting…';
      if (openAnyway) {
        openAnyway.disabled = false;
        openAnyway.classList.add('on');
      }
      armStallWatchdog();
      return;
    }
    status.textContent = 'Update stalled — opening Duet…';
    void openApp();
  }, DOWNLOAD_STALL_MS);
}

// 25s fallback: if the update check itself hangs, open Duet. While a
// download is in progress, re-arm instead of opening (the stall watchdog
// owns hung downloads); once the installer is running, do not re-arm —
// nothing may interrupt the install.
function armFallback() {
  if (fallbackTimer) clearTimeout(fallbackTimer);
  fallbackTimer = setTimeout(() => {
    fallbackTimer = null;
    if (opened) return;
    if (installing) {
      if (!installPhase) armFallback();
      return;
    }
    logError(new Error(`Update check did not finish within ${FALLBACK_OPEN_AFTER_MS / 1000}s`));
    void openApp();
  }, FALLBACK_OPEN_AFTER_MS);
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
  // Never open main while the installer is replacing files, and not
  // during a healthy download either. The button is only usable before
  // the download starts or after the stall watchdog re-enables it for a
  // hung download.
  if (opened || installPhase) return;
  if (installing && !downloadStalled) return;
  void openApp();
});

// Click anywhere to skip the splash (like tap-to-skip on Android),
// except while an update is downloading/installing.
document.body?.addEventListener('click', (event) => {
  if (opened || installPhase) return;
  if (installing && !downloadStalled) return;
  if (event.target === openAnyway) return;
  void openApp();
});

async function run() {
  // Clear last launch's handover flag first: the main window's deep-link
  // queue waits for 'duet-splash-done', and a stale value from a previous
  // run would let it process an auth callback before this splash has
  // handed over. openApp() sets it again for this launch.
  try { localStorage.removeItem('duet-splash-done'); } catch { /* ignore */ }
  // Escape hatches first, so they exist even if everything below hangs.
  buttonTimer = setTimeout(() => {
    if (!opened) openAnyway?.classList.add('on');
  }, OPEN_ANYWAY_AFTER_MS);
  armFallback();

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
      setTimeout(() => { void openApp(); }, Math.max(450, splashRemainingMs()));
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
      if (event.event === 'Finished') {
        // Download done, installer running: stop the stall watchdog and
        // lock "Open anyway" again — nothing may open Duet mid-install.
        installPhase = true;
        downloadStalled = false;
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = null;
        if (openAnyway) openAnyway.disabled = true;
        fill.style.transform = 'scaleX(1)';
        status.textContent = 'Installing update…';
        return;
      }
      // Progress resumed after a stall: lock "Open anyway" again and
      // restart the stall clock.
      if (downloadStalled) {
        downloadStalled = false;
        if (openAnyway) openAnyway.disabled = true;
        status.textContent = `Updating Duet to ${update.version}…`;
      }
      armStallWatchdog();
      if (event.event === 'Started') total = event.data.contentLength || 0;
      if (event.event === 'Progress') {
        downloaded += event.data.chunkLength;
        if (total > 0) fill.style.transform = `scaleX(${Math.min(1, downloaded / total)})`;
      }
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
      // Install is complete, so opening Duet is safe again.
      installPhase = false;
      void openApp();
    }, 3000);
  } catch (error) {
    // Never trap the user on the splash screen if the update fails, but
    // don't fail silently either: log it and say so briefly.
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = null;
    installing = false;
    installPhase = false;
    downloadStalled = false;
    if (openAnyway) openAnyway.disabled = false;
    void setUpdating(false);
    logError(error);
    if (opened) return;
    status.textContent = 'Update failed — opening Duet…';
    setTimeout(() => { void openApp(); }, minimizedStart ? 0 : Math.max(900, splashRemainingMs()));
  }
}

void run();
