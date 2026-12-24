// Desktop tray mode: the window is hidden (document.hidden) while the app
// keeps running, and desktop toasts only fire while hidden/unfocused — so
// pausing every poll on hidden made tray notifications impossible. In the
// desktop shell only, keep polling while hidden at a slow cadence (60s also
// matches Chromium's intensive timer throttling for hidden pages). The web
// behaviour is unchanged: hidden tabs still pause and refresh on return.
const HIDDEN_DESKTOP_DELAY = 60_000;

function desktopShell() {
  return typeof window !== 'undefined' && Boolean(
    window.__TAURI_INTERNALS__ || window.__TAURI__
    || document.documentElement?.classList.contains('duet-desktop'));
}

// A slow first response must survive the refresh interval on a cold server.
export function visiblePoll(load, delay) {
  let pending = false;
  let timer;
  let stopped = false;
  const canPoll = () => !document.hidden || desktopShell();
  const nextDelay = () => (document.hidden ? Math.max(delay, HIDDEN_DESKTOP_DELAY) : delay);
  async function refresh() {
    if (stopped || pending || !canPoll()) return;
    clearTimeout(timer);
    pending = true;
    try {
      await load();
    } finally {
      pending = false;
      if (!stopped && canPoll()) timer = setTimeout(refresh, nextDelay());
    }
  }
  function onVisibility() {
    clearTimeout(timer);
    if (!document.hidden) refresh();
    // Hidden in the tray: schedule the slow poll. If a load is in flight its
    // finally block schedules instead, so polls never overlap.
    else if (!pending && desktopShell()) timer = setTimeout(refresh, nextDelay());
  }
  document.addEventListener('visibilitychange', onVisibility);
  refresh();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

// Allow a cold start, but let a stalled request yield to the next poll.
export function pollSignal(signal) {
  return AbortSignal.any && AbortSignal.timeout
    ? AbortSignal.any([signal, AbortSignal.timeout(75000)])
    : signal;
}
